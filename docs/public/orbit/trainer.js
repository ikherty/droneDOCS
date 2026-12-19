// SPDX-License-Identifier: GPL-3.0-or-later
export const clamp = (v, min = -1, max = 1) => Math.min(max, Math.max(min, v));
const deg = 180 / Math.PI;
export function metrics({ pose: f, peak }, tilt = 18) {
  const [x, h, z, i, j, k, w, vx, vy, vz] = f;
  const r = Math.hypot(x, z + 5),
    nx = x / Math.max(0.001, r),
    nz = (z + 5) / Math.max(0.001, r);
  const speed = vx * nz - vz * nx,
    dr = vx * nx + vz * nz;
  // Body axes in the Y-up world. Express the beacon in camera space.
  const forward = [-2 * (i * k + j * w), -2 * (j * k - i * w), 2 * (i * i + j * j) - 1];
  const up = [2 * (i * j - k * w), 1 - 2 * (i * i + k * k), 2 * (j * k + i * w)];
  const right = [1 - 2 * (j * j + k * k), 2 * (i * j + k * w), 2 * (i * k - j * w)];
  const dot = (a) => -x * a[0] + (2 - h) * a[1] - (z + 5) * a[2];
  const a = tilt / deg,
    y = dot(up) * Math.cos(a) - dot(forward) * Math.sin(a),
    dx = dot(right);
  const aim = Math.atan2(Math.hypot(dx, y), dot(forward) * Math.cos(a) + dot(up) * Math.sin(a)) * deg;
  return { h, r, nx, nz, speed, dr, vx, vy, vz, aim, y, dx, forward, up, peak };
}

// Virtual radio, Angle mode only. No direct writes to the pose or motor state.
export function demo(f, t) {
  if (t < 0.5) return [0, 0, 0, 0];
  const { h, r, nx, nz, speed, vx, vy, vz, forward, up } = metrics(f);
  const target = 4 * clamp((t - 3.5) / 3, 0, 1);
  const length = Math.max(2, r);
  const radial = -((speed * speed) / length + (r - 5) * 3.2);
  const ax = nx * radial + 2.6 * (nz * 1.196 * target - vx);
  const az = nz * radial + 2.6 * (-nx * 1.196 * target - vz);
  const yaw = Math.atan2(-forward[0], -forward[2]);
  const err = Math.atan2(nx, nz) - yaw;
  const rate = -deg * (speed / length + 4 * Math.sin(err));
  const angle = (v) => clamp(inverse(deg * Math.atan2(v, 9.81), 6, 54), -0.72, 0.72);
  const gas = clamp(0.218 + 0.093 * (2 - h) - 0.064 * vy + 0.105 * (1 - up[1]), 0.06, 0.55);
  return [
    angle(ax * Math.cos(yaw) - az * Math.sin(yaw)),
    angle(-ax * Math.sin(yaw) - az * Math.cos(yaw)),
    gas,
    clamp(inverse(rate, 90, 520), -0.45, 0.45),
  ];
}
function inverse(v, b, c) {
  return (Math.sign(v) * (Math.sqrt(b * b + 4 * c * Math.abs(v)) - b)) / (2 * c);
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

export class Coach {
  laps = 0;
  time = 0;
  scores = [0, 0, 0, 0];
  hint = "";
  candidate = "";
  delay = 0;
  get score() {
    return this.scores.reduce((a, b) => a + b) / 4;
  }
  update(m, dt) {
    const next = cue(m);
    if (this.candidate !== next) {
      this.candidate = next;
      this.delay = 0;
    }
    this.delay += dt;
    if (!this.hint || this.delay >= 0.14) this.hint = next;
    const { h, r, speed, aim, nx, nz } = m;
    const delta = this.prev
      ? Math.atan2(nx * this.prev.nz - nz * this.prev.nx, nx * this.prev.nx + nz * this.prev.nz)
      : 0;
    this.prev = m;
    if (Math.abs(h - 2) > 1.5 || Math.abs(r - 5) > 2) {
      this.laps = 0;
      this.time = 0;
      this.scores.fill(0);
      return;
    }
    if (!this.time && (Math.abs(h - 2) > 0.55 || Math.abs(r - 5) > 0.8 || speed < 0.8)) return;
    this.laps = clamp(this.laps + delta / (2 * Math.PI), 0, 2);
    this.time += dt;
    const errors = [(h - 2) / 0.3, (r - 5) / 0.5, aim / 8, (speed - 4) / 0.65];
    errors.forEach((v, i) => {
      this.scores[i] += ((100 / (1 + 0.25 * v * v) - this.scores[i]) * dt) / this.time;
    });
  }
}
