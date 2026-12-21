// SPDX-License-Identifier: GPL-3.0-or-later
export const clamp = (v, min = -1, max = 1) => Math.min(max, Math.max(min, v));
const deg = 180 / Math.PI;
export function axes(pose) {
  const [, , , i, j, k, w] = pose;
  const forward = [-2 * (i * k + j * w), -2 * (j * k - i * w), 2 * (i * i + j * j) - 1];
  const up = [2 * (i * j - k * w), 1 - 2 * (i * i + k * k), 2 * (j * k + i * w)];
  const right = [1 - 2 * (j * j + k * k), 2 * (i * j + k * w), 2 * (i * k - j * w)];
  return { forward, up, right };
}
export function metrics({ pose: f, peak }, tilt = 18) {
  const [x, h, z, , , , , vx, vy, vz] = f;
  const r = Math.hypot(x, z + 5),
    nx = x / Math.max(0.001, r),
    nz = (z + 5) / Math.max(0.001, r);
  const speed = vx * nz - vz * nx,
    dr = vx * nx + vz * nz;
  const { forward, up, right } = axes(f);
  const dot = (a) => -x * a[0] + (2 - h) * a[1] - (z + 5) * a[2];
  const a = tilt / deg,
    y = dot(up) * Math.cos(a) - dot(forward) * Math.sin(a),
    dx = dot(right);
  const aim = Math.atan2(Math.hypot(dx, y), dot(forward) * Math.cos(a) + dot(up) * Math.sin(a)) * deg;
  return { h, r, nx, nz, speed, dr, vx, vy, vz, aim, y, dx, forward, up, right, peak };
}

export function cue({ h, r, speed, vy, dr, aim, y, dx, up, peak }) {
  const ph = h + 0.35 * vy,
    pr = r + 0.35 * dr;
  if (up[1] < 0.62 || (ph < 1.73 && (peak > 0.95 || (pr < 4.5 && up[1] < 0.9)))) return "Уменьши наклон";
  if (ph < 1.73 && vy < 0.35) return "Газ +  ·  добавь тягу";
  if (ph > 2.27 && vy > -0.35) return "Газ −  ·  плавно убавь";
  if (Math.abs(h - 2) > 0.45 || Math.abs(vy) > 1.5) return "Стабилизируй высоту на 2 м";
  if (aim > 10 && (Math.abs(dx) > Math.abs(y) || aim > 90))
    return dx >= 0 ? "Yaw  ·  поверни вправо" : "Yaw  ·  поверни влево";
  if (pr > 5.45 && dr > -0.25) return "Наклонись к столбу";
  if (pr < 4.55 && dr < 0.25) return "Уменьши наклон к столбу";
  if (speed < 2) return "Roll  ·  крен вправо";
  if (aim > 10) return y > 0 ? "Pitch  ·  подними нос" : "Pitch  ·  опусти нос";
  if (speed < 3.4) return "Roll  ·  крен вправо";
  if (speed > 4.6) return "Roll  ·  чуть влево";
  return "Держи темп";
}

// Tolerances also set the relative weight of incidents in the replay.
export function orbitErrors({ h, r, aim, speed }) {
  return [(h - 2) / 0.3, (r - 5) / 0.5, aim / 8, (speed - 4) / 0.65];
}
export class Coach {
  laps = 0;
  time = 0;
  scores = [0, 0, 0, 0];
  mean = [0, 0, 0, 0];
  worst = [0, 0, 0, 0];
  cruise = false;
  hint = "";
  candidate = "";
  delay = 0;
  get score() {
    return this.scores.reduce((a, b) => a + b) / 4;
  }
  update(m, dt, input, target) {
    let next = cue(m);
    // When the pilot has already compensated, the vertical speed takes time to follow.
    const add = next.startsWith("Газ +");
    const cut = next.startsWith("Газ −");
    if (input && target && (add || cut) && (add ? input[2] >= target[2] - 0.008 : input[2] <= target[2] + 0.008)) {
      next = "Стабилизируй высоту на 2 м";
    }
    if (this.candidate !== next) {
      this.candidate = next;
      this.delay = 0;
    }
    this.delay += dt;
    const vertical =
      ((add || cut) && Math.abs(m.vy) > 0.35) || this.hint.startsWith("Газ") || next === "Уменьши наклон";
    if (!this.hint || this.delay >= (vertical ? 0.02 : 0.14)) this.hint = next;
    const { h, r, speed, nx, nz } = m;
    const delta = this.prev
      ? Math.atan2(nx * this.prev.nz - nz * this.prev.nx, nx * this.prev.nx + nz * this.prev.nz)
      : 0;
    this.prev = m;
    if (Math.abs(h - 2) > 1.5 || Math.abs(r - 5) > 2) {
      this.laps = 0;
      this.time = 0;
      this.scores.fill(0);
      this.mean.fill(0);
      this.worst.fill(0);
      this.cruise = false;
      return;
    }
    if (!this.time && (Math.abs(h - 2) > 0.55 || Math.abs(r - 5) > 0.8 || speed < 0.8)) return;
    this.laps = clamp(this.laps + delta / (2 * Math.PI), 0, 2);
    this.time += dt;
    // Allow acceleration and framing on entry, but not indefinitely at low speed.
    this.cruise ||= speed >= 3.4 || this.time >= 2.6;
    orbitErrors(m).forEach((v, i) => {
      const quality = 100 / (1 + 0.25 * v * v);
      this.mean[i] += ((quality - this.mean[i]) * dt) / this.time;
      // Preserve brief large losses without charging twice for small corrections.
      if (i < 2 || this.cruise) this.worst[i] = Math.max(this.worst[i], Math.abs(v));
      const peak = Math.max(0, this.worst[i] - 0.45);
      const ceiling = 100 / (1 + 0.6 * peak * peak);
      this.scores[i] = Math.min(this.mean[i], 0.25 * this.mean[i] + 0.75 * ceiling);
    });
  }
}
