// SPDX-License-Identifier: GPL-3.0-or-later
#include <emscripten/emscripten.h>
#include <libfpv.h>

#include <algorithm>
#include <cmath>

#define WEB extern "C" EMSCRIPTEN_KEEPALIVE

namespace {
fpv_drone *drone;
fpv_frame frame;
// Packed for one copy out of the Wasm heap per sample. See physics.js.
float state[14];
float audio[4096];

fpv_result loadField() {
    // Ground and the same 32-sided beacon as in scene.js. Y is up.
    constexpr unsigned sides = 32;
    constexpr unsigned cap = 4 + 2 * sides;
    float xyz[(cap + 1) * 3] = {-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200};
    uint32_t indices[6 + sides * 9] = {0, 2, 1, 0, 3, 2};
    xyz[cap * 3 + 1] = 4;
    xyz[cap * 3 + 2] = -5;

    for (unsigned i = 0; i < sides; ++i) {
        const float a = i * 6.28318530718f / sides;
        const unsigned u = 4 + 2 * i, v = 4 + 2 * ((i + 1) % sides);
        for (unsigned j = 0; j < 2; ++j) {
            float *p = xyz + (u + j) * 3;
            p[0] = 0.28f * std::sin(a);
            p[1] = j * 4;
            p[2] = -5 + 0.28f * std::cos(a);
        }
        const uint32_t face[] = {u, v, u + 1, u + 1, v, v + 1, cap, u + 1, v + 1};
        std::copy_n(face, 9, indices + 6 + 9 * i);
    }
    fpv_mesh mesh{};
    mesh.positions = xyz;
    mesh.vertex_count = cap + 1;
    mesh.indices = indices;
    mesh.triangle_count = 2 + sides * 3;
    return fpv_static_surfaces_load(&mesh, 1);
}
} // namespace

WEB const char *boot() {
    fpv_global_config cfg;
    fpv_global_config_defaults(&cfg);
    cfg.timing = FPV_TIMING_MANUAL;
    cfg.coords = fpv_coords_preset(FPV_COORDS_Y_UP_RIGHT_HANDED, 1);
    cfg.flags = FPV_INIT_NO_DEVICE_INPUT | FPV_INIT_NO_CONFIGURATOR | FPV_INIT_NO_LENS_DISTORTION;
    cfg.data_dir = "/training";
    if (fpv_global_init(&cfg) != FPV_OK || loadField() != FPV_OK) return fpv_last_error();

    fpv_drone_desc desc;
    fpv_drone_desc_defaults(&desc);
    desc.preset = "freestyler-5";
    if (fpv_drone_create(&desc, &drone) != FPV_OK) return fpv_last_error();
    frame.struct_size = sizeof(frame);
    fpv_audio_configure(48000, 1);
    return nullptr;
}

WEB void respawn() {
    const float p[] = {0, 0, 0}, q[] = {0, 0, 0, 1};
    fpv_drone_repair(drone);
    fpv_drone_reset(drone, p, q);
}

WEB float *advance(float dt, float roll, float pitch, float gas, float yaw, int arm, int angle) {
    // AETR and six auxiliary switches. All channels use the range [-1, 1].
    const float ch[] = {roll, pitch, gas * 2 - 1, yaw, arm ? 1.f : -1.f, angle ? 1.f : -1.f, -1, -1, 1, -1};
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
    return state;
}

WEB const char *reason() { return frame.arming_disable_text; }
WEB const char *errorText() { return fpv_last_error(); }

WEB float *sound() {
    fpv_audio_read(audio, 4096);
    return audio;
}
