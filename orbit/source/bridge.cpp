// SPDX-License-Identifier: GPL-3.0-or-later
#include <emscripten/emscripten.h>
#include <libfpv.h>

#include <algorithm>
#include <cstdio>
#include <string>
#include <cstring>
#include <vector>

#define WEB extern "C" EMSCRIPTEN_KEEPALIVE

namespace {
fpv_drone *drone;
fpv_frame frame;
// Packed for one copy out of the Wasm heap per sample. See physics.js.
float state[16];
float audio[4096];

// JS supplies the same non-indexed triangles as the course renderer, in metres.
std::vector<float> obstacle;

fpv_result loadField() {
    const float ground[] = {-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200};
    const uint32_t indices[] = {0, 2, 1, 0, 3, 2};
    fpv_mesh mesh[2]{};
    mesh[0].positions = ground;
    mesh[0].vertex_count = 4;
    mesh[0].indices = indices;
    mesh[0].triangle_count = 2;
    mesh[1].positions = obstacle.data();
    mesh[1].vertex_count = obstacle.size() / 3;
    mesh[1].triangle_count = obstacle.size() / 9;
    return fpv_static_surfaces_load(mesh, obstacle.empty() ? 1 : 2);
}
} // namespace

WEB float *obstacleBuffer(unsigned triangles) {
    obstacle.resize(9 * triangles);
    return obstacle.data();
}

WEB int applyField() { return loadField(); }

// `preset` is a quad's name or file name in /training/presets/quad. The page
// may write its own quad JSON there before boot; libfpv never touches it.
WEB const char *boot(const char *preset) {
    fpv_global_config cfg;
    fpv_global_config_defaults(&cfg);
    cfg.timing = FPV_TIMING_MANUAL;
    cfg.coords = fpv_coords_preset(FPV_COORDS_Y_UP_RIGHT_HANDED, 1);
    cfg.flags = FPV_INIT_NO_DEVICE_INPUT | FPV_INIT_NO_CONFIGURATOR | FPV_INIT_NO_LENS_DISTORTION;
    cfg.data_dir = "/training";
    if (fpv_global_init(&cfg) != FPV_OK || loadField() != FPV_OK) return fpv_last_error();

    fpv_drone_desc desc;
    fpv_drone_desc_defaults(&desc);
    desc.preset = preset && *preset ? preset : "freestyler-5";
    if (fpv_drone_create(&desc, &drone) != FPV_OK) return fpv_last_error();
    frame.struct_size = sizeof(frame);
    fpv_audio_configure(48000, 1);
    return nullptr;
}

// The manual Wasm simulation runs on the calling thread. Only change the
// three rate curves while disarmed. Importing an entire diff would also
// overwrite the trainer's AUX switches and the preset's flight settings.
WEB int setRates(int type, int r0, int r1, int r2, int p0, int p1, int p2, int y0, int y1, int y2) {
    constexpr const char *names[] = {"BETAFLIGHT", "RACEFLIGHT", "KISS", "ACTUAL", "QUICK"};
    constexpr const char *axes[] = {"roll", "pitch", "yaw"};
    constexpr int maxRC[] = {255, 200, 255, 200, 255};
    constexpr int maxRate[] = {100, 255, 99, 200, 200};
    if (type < 0 || type >= 5 || (frame.flags & FPV_DRONE_ARMED)) return 0;
    const int values[3][3] = {{r0, r1, r2}, {p0, p1, p2}, {y0, y1, y2}};
    std::string script = std::string("set rates_type = ") + names[type] + "\n";
    for (int i = 0; i < 3; ++i) {
        const auto &v = values[i];
        if (v[0] < 1 || v[0] > maxRC[type] || v[1] < 0 || v[1] > maxRate[type] ||
            v[2] < 0 || v[2] > 100) return 0;
        char line[128];
        std::snprintf(line, sizeof(line), "set %s_rc_rate = %d\nset %s_srate = %d\nset %s_expo = %d\n",
                      axes[i], v[0], axes[i], v[1], axes[i], v[2]);
        script += line;
    }
    script += "save";  // libfpv applies this without reboot, reinitialising Betaflight RC processing.
    char *output = nullptr;
    const auto rc = fpv_cli_exec(script.c_str(), &output);
    const bool ok = rc == FPV_OK && output && !std::strstr(output, "###ERROR") &&
                    !std::strstr(output, "# refused") && !std::strstr(output, "ERR_CMD_NA");
    fpv_free(output);
    return ok;
}

// Betaflight has no Configurator in a web page (libfpv docs/WEB.md, Limits).
// The page offers its CLI and `diff all` import instead. Only while disarmed.
namespace {
std::string reply;
const char *keep(char *text) {
    reply = text ? text : "";
    fpv_free(text);
    return reply.c_str();
}
} // namespace

WEB const char *cli(const char *commands) {
    if (frame.flags & FPV_DRONE_ARMED) return nullptr;
    char *output = nullptr;
    if (fpv_cli_exec(commands, &output) != FPV_OK) {
        fpv_free(output);
        return nullptr;
    }
    return keep(output);
}

// libfpv drops hardware lines, keeps ARM on AUX1 and moves other modes to
// AUX2-AUX6. The page then puts the trainer's own switches back.
WEB const char *importDiff(const char *text) {
    if (frame.flags & FPV_DRONE_ARMED) return nullptr;
    char *report = nullptr;
    if (fpv_import_betaflight_diff(text, &report) != FPV_OK) {
        fpv_free(report);
        return nullptr;
    }
    return keep(report);
}

WEB const char *presetDirectory() { return fpv_preset_directory(); }

// Betaflight's UART1 for the Configurator, carried by the page over a relay
// (configurator.js). See serial_ws_web.c.
extern "C" {
int orbitSerialLink(int uart, int on);
int orbitSerialPush(int uart, const unsigned char *data, int size);
int orbitSerialPull(int uart, unsigned char *out, int capacity);
}
WEB int serialLink(int on) { return orbitSerialLink(0, on); }
WEB int serialPush(const unsigned char *data, int size) { return orbitSerialPush(0, data, size); }
WEB int serialPull(unsigned char *out, int capacity) { return orbitSerialPull(0, out, capacity); }

WEB void respawn() {
    const float p[] = {0, 0, 0}, q[] = {0, 0, 0, 1};
    fpv_drone_repair(drone);
    fpv_drone_reset(drone, p, q);
}

WEB float *advance(float dt, float roll, float pitch, float gas, float yaw, int arm) {
    // AETR and six auxiliaries. AUX2 stays low for Acro, AUX5 enables Air Mode.
    const float ch[] = {roll, pitch, gas * 2 - 1, yaw, arm ? 1.f : -1.f, -1, -1, -1, 1, -1};
    fpv_input_set_channels(ch, 10);
    if (fpv_step(dt) != FPV_OK || fpv_drone_tick(drone, dt, &frame) != FPV_OK) return nullptr;

    std::copy_n(frame.position, 3, state);
    std::copy_n(frame.rotation, 4, state + 3);
    std::copy_n(frame.velocity, 3, state + 7);
    state[10] = frame.battery.voltage;
    state[11] = (frame.flags & FPV_DRONE_ARMED) != 0;
    state[12] = (frame.flags & FPV_DRONE_CRASHED) != 0;
    state[13] = 0;
    for (const auto &motor : frame.motors) state[13] = std::max(state[13], motor.command);
    state[14] = frame.impact_count;
    state[15] = (frame.flags & (FPV_DRONE_MODE_ANGLE | FPV_DRONE_MODE_HORIZON)) == 0;
    return state;
}

WEB const char *reason() { return frame.arming_disable_text; }
WEB const char *errorText() { return fpv_last_error(); }

WEB float *sound() {
    fpv_audio_read(audio, 4096);
    return audio;
}
