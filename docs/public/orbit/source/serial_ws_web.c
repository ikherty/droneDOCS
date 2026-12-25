// Orbit Lab - Betaflight's UARTs in the browser. Replaces libfpv's
// src/server/core/serial_ws_web.c, which drops every byte because a web page
// cannot accept the Configurator's connection. Here the page itself carries
// the bytes: it connects out to a relay (configurator.js, relay/ in the
// repository) that the Configurator also connects to, and moves MSP between
// the relay and these buffers with orbitSerialPush and orbitSerialPull. The build runs on
// one thread, so the ring buffers need no atomics.
// SPDX-License-Identifier: GPL-3.0-or-later
#include <stdbool.h>
#include <stdint.h>

#include "platform.h"

#include "common/utils.h"
#include "io/serial.h"
#include "drivers/serial_ws.h"

// libfpv.a keeps only default-visibility symbols global; bridge.cpp calls these.
#define ORBIT_EXPORT __attribute__((visibility("default"), used))

static int wsBasePort = 5760;
static const struct serialPortVTable wsVTable;
static wsPort_t wsSerialPorts[SERIAL_PORT_COUNT];
// UART1 carries the Configurator. Betaflight writes a whole reply, or a whole
// CLI `dump all` (about 30 KB), within one step and spins while the buffer is
// full, but the page can only drain it between steps: give UART1 room for it.
static uint8_t uart1Tx[1 << 16];

static uint32_t ringNext(uint32_t i, uint32_t size) { return i + 1 >= size ? 0 : i + 1; }

serialPort_t *serialWsOpen(serialPortIdentifier_e identifier, serialReceiveCallbackPtr rxCallback,
                           void *rxCallbackData, uint32_t baudRate, portMode_e mode, portOptions_e options)
{
    int id = findSerialPortIndexByIdentifier(identifier);
    if (id < 0 || id >= (int)ARRAYLEN(wsSerialPorts)) {
        return NULL;
    }
    wsPort_t *s = &wsSerialPorts[id];
    // Betaflight reopens its ports when it reboots: keep a linked page linked
    // and keep the bytes in flight, such as the reply to MSP_REBOOT.
    const bool connected = s->connected;
    if (!s->port.vTable) {
        s->port.rxBufferHead = s->port.rxBufferTail = 0;
        s->port.txBufferHead = s->port.txBufferTail = 0;
    }
    s->id = id;
    s->port.vTable = &wsVTable;
    s->port.rxBufferSize = RX_BUFFER_SIZE;
    s->port.txBufferSize = id == 0 ? sizeof(uart1Tx) : TX_BUFFER_SIZE;
    s->port.rxBuffer = s->rxBuffer;
    s->port.txBuffer = id == 0 ? uart1Tx : s->txBuffer;
    s->port.rxCallback = rxCallback;
    s->port.rxCallbackData = rxCallbackData;
    s->port.mode = mode;
    s->port.baudRate = baudRate;
    s->port.options = options;
    s->connected = connected;
    return (serialPort_t *)s;
}

static uint32_t wsTotalRxBytesWaiting(const serialPort_t *instance)
{
    const uint32_t head = instance->rxBufferHead, tail = instance->rxBufferTail;
    return head >= tail ? head - tail : instance->rxBufferSize + head - tail;
}

static uint32_t wsTotalTxBytesFree(const serialPort_t *instance)
{
    const wsPort_t *s = (const wsPort_t *)instance;
    const uint32_t head = instance->txBufferHead, tail = instance->txBufferTail;
    const uint32_t used = head >= tail ? head - tail : instance->txBufferSize + head - tail;
    const uint32_t free = (instance->txBufferSize - 1) - used;
    // Nothing drains the buffer while Betaflight runs, so a blocking write that
    // waits for room would spin forever. Unlinked, or with too little room
    // left, report it empty: wsWrite() drops what does not fit, like a USB VCP
    // with no host.
    if (!s->connected || free < 1024) {
        return instance->txBufferSize - 1;
    }
    return free;
}

// The page drains the buffer between steps; Betaflight waiting for it within
// one (before an MSP or CLI reboot) would never end.
static bool isWsTransmitBufferEmpty(const serialPort_t *instance)
{
    UNUSED(instance);
    return true;
}

static uint8_t wsRead(serialPort_t *instance)
{
    const uint32_t tail = instance->rxBufferTail;
    const uint8_t ch = instance->rxBuffer[tail];
    instance->rxBufferTail = ringNext(tail, instance->rxBufferSize);
    return ch;
}

static void wsWrite(serialPort_t *instance, uint8_t ch)
{
    wsPort_t *s = (wsPort_t *)instance;
    const uint32_t head = instance->txBufferHead, next = ringNext(head, instance->txBufferSize);
    if (!s->connected || next == instance->txBufferTail) {
        return;
    }
    instance->txBuffer[head] = ch;
    instance->txBufferHead = next;
}

// --- The page's side ----------------------------------------------------------------
// `uart` counts from 0 for UART1, the port the Configurator uses.

static wsPort_t *orbitPort(int uart)
{
    return uart >= 0 && uart < (int)ARRAYLEN(wsSerialPorts) ? &wsSerialPorts[uart] : NULL;
}

// While linked Betaflight's replies are kept for the page; unlinking drops them.
ORBIT_EXPORT int orbitSerialLink(int uart, int on)
{
    wsPort_t *s = orbitPort(uart);
    if (!s || !s->port.vTable) {
        return 0;
    }
    s->connected = on != 0;
    s->port.rxBufferTail = s->port.rxBufferHead;
    s->port.txBufferTail = s->port.txBufferHead;
    return 1;
}

// Bytes from the Configurator. Returns how many fitted; the rest must wait.
ORBIT_EXPORT int orbitSerialPush(int uart, const uint8_t *data, int size)
{
    wsPort_t *s = orbitPort(uart);
    if (!s || !s->connected) {
        return 0;
    }
    serialPort_t *p = &s->port;
    int n = 0;
    for (; n < size; n++) {
        const uint32_t next = ringNext(p->rxBufferHead, p->rxBufferSize);
        if (next == p->rxBufferTail) {
            break;
        }
        if (p->rxCallback) {
            p->rxCallback(data[n], p->rxCallbackData);
            continue;
        }
        p->rxBuffer[p->rxBufferHead] = data[n];
        p->rxBufferHead = next;
    }
    return n;
}

// Betaflight's bytes for the Configurator, up to `capacity`.
ORBIT_EXPORT int orbitSerialPull(int uart, uint8_t *out, int capacity)
{
    wsPort_t *s = orbitPort(uart);
    if (!s) {
        return 0;
    }
    serialPort_t *p = &s->port;
    int n = 0;
    while (n < capacity && p->txBufferTail != p->txBufferHead) {
        out[n++] = p->txBuffer[p->txBufferTail];
        p->txBufferTail = ringNext(p->txBufferTail, p->txBufferSize);
    }
    return n;
}

// --- SimITL's serial API ------------------------------------------------------------

void wsDataIn(wsPort_t *instance, uint8_t *ch, int size) { orbitSerialPush(instance->id, ch, size); }
void wsDataOut(wsPort_t *instance) { UNUSED(instance); }
void wsUpdate(void) {}
void wsCancel(void) {}
void wsStop(void) {}
void wsRestart(void) {}
void wsSetEnabled(int enabled) { UNUSED(enabled); }
void wsSetBasePort(int basePort) { wsBasePort = basePort; }
int wsGetBasePort(void) { return wsBasePort; }
int wsGetClientCount(void)
{
    int count = 0;
    for (unsigned i = 0; i < ARRAYLEN(wsSerialPorts); i++) {
        count += wsSerialPorts[i].connected;
    }
    return count;
}
int wsActivePortCount(void) { return 0; }

static const struct serialPortVTable wsVTable = {
    .serialWrite = wsWrite,
    .serialTotalRxWaiting = wsTotalRxBytesWaiting,
    .serialTotalTxFree = wsTotalTxBytesFree,
    .serialRead = wsRead,
    .serialSetBaudRate = NULL,
    .isSerialTransmitBufferEmpty = isWsTransmitBufferEmpty,
    .setMode = NULL,
    .setCtrlLineStateCb = NULL,
    .setBaudRateCb = NULL,
    .writeBuf = NULL,
    .beginWrite = NULL,
    .endWrite = NULL,
};
