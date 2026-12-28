// SPDX-License-Identifier: GPL-3.0-or-later
import * as T from "./vendor/three.js";
import { gate, gateBars } from "./fields.js";
import { lessons } from "./lessons.js";

// Overview centre height, position down the runway and camera range, in metres.
const views = { roll: [2.55, 5, 11.8], split: [4.6, 4, 16], powerloop: [3.8, 7.3, 17.4], free: [3.8, 7.3, 17.4] };
const tau = 2 * Math.PI;
const v = (x, y, z) => new T.Vector3(x, y, z);
const lime = 0xd6ff51,
  orange = 0xff622b,
  ink = 0x192832,
  white = 0xf5f2e4;
const radial = (a, r, h = 0) => v(Math.sin(a) * r, h, Math.cos(a) * r - 5);
const material = (color, lit) =>
  lit ? new T.MeshStandardMaterial({ color, roughness: 0.88, flatShading: true }) : new T.MeshBasicMaterial({ color });
function paintPad(runway = false) {
  const c = document.createElement("canvas");
  c.width = c.height = 2048;
  const g = c.getContext("2d");
  g.translate(1024, 1024);
  g.scale(64, 64);
  g.fillStyle = "#445664";
  g.fillRect(-16, -16, 32, 32);
  function line(x1, y1, x2, y2, w, color) {
    g.beginPath();
    g.strokeStyle = color;
    g.lineWidth = w;
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  }
  for (let i = -16; i <= 16; i++) {
    line(i, -16, i, 16, 0.018, "#566874");
    line(-16, i, 16, i, 0.018, "#566874");
  }
  function circle(r, width, color, dash = []) {
    g.beginPath();
    g.lineWidth = width;
    g.strokeStyle = color;
    g.setLineDash(dash);
    g.arc(0, 0, r, 0, tau);
    g.stroke();
    g.setLineDash([]);
  }
  if (runway) {
    // The texture origin lies five metres down the runway.
    g.fillStyle = "#3a4f5d";
    g.fillRect(-2.5, -13, 5, 21);
    g.setLineDash([0.52, 0.38]);
    line(0, 7, 0, -13, 0.055, "#a6c4cc");
    g.setLineDash([]);
    for (const dir of [-1, 1]) {
      const x = dir * 2.5;
      line(x, 8, x, -13, 0.07, "#b5e3e1");
      line(x * 1.1, 8, x * 1.1, -13, 0.025, "#99acb4");
      for (let d = -2; d <= 18; d++) {
        const z = 5 - d;
        line(x, z, x + dir * (d % 2 ? 0.38 : 0.66), z, 0.045, "#aec4cc");
        if (d % 2 === 0) {
          g.save();
          g.translate(x + dir * 1.1, z);
          g.rotate((dir * Math.PI) / 2);
          g.fillStyle = "#b6c8cf";
          g.font = "bold 0.39px monospace";
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(String(d).padStart(2, "0"), 0, 0);
          g.restore();
        }
      }
      for (let z = 6; z >= -12; z -= 3) {
        const lane = dir * 1.8;
        line(lane - 0.18, z + 0.12, lane, z - 0.18, 0.065, "#d4fc55");
        line(lane + 0.18, z + 0.12, lane, z - 0.18, 0.065, "#d4fc55");
      }
    }
    g.save();
    g.translate(0, 5);
    circle(0.63, 0.055, "#e7f2ef");
    circle(0.84, 0.074, "#ff7b37", [0.28, 0.16]);
    g.restore();
    for (const side of [-1, 1]) {
      g.save();
      g.translate(side * 5.2, 0);
      g.rotate((side * Math.PI) / 2);
      g.font = "bold 0.85px sans-serif";
      g.fillStyle = "#839aa5";
      g.textAlign = "center";
      g.fillText("ACRO   /   ORBIT LAB", 0, 0);
      g.restore();
    }
  } else {
    circle(12, 0.15, "#96a4a8");
    circle(11.6, 0.035, "#96a4a8");
    circle(9, 0.02, "#aabbc0", [0.3, 0.22]);
    circle(5, 1, "#516873");
    circle(4.5, 0.034, "#a1bec5");
    circle(5.5, 0.034, "#a1bec5");
    circle(5, 0.07, "#b5e3e1", [0.32, 0.204]);
    circle(2, 0.08, "#f8f2da");
    circle(1.7, 0.12, "#ff7b37", [0.23, 0.215]);
    for (let i = 0; i < 120; i++) {
      g.save();
      g.rotate((i * tau) / 120);
      line(0, 5.55, 0, i % 5 ? 5.68 : 5.95, i % 5 ? 0.025 : 0.055, "#b2c5ca");
      if (i % 10 === 0) {
        line(-0.2, 4.78, 0.09, 5, 0.085, "#dcff61");
        line(-0.2, 5.22, 0.09, 5, 0.085, "#dcff61");
        g.translate(0, 6.65);
        g.fillStyle = "#9fb4bc";
        g.textAlign = "center";
        g.font = "bold 0.44px monospace";
        g.fillText(String(i * 3).padStart(3, "0"), 0, 0);
      }
      g.restore();
    }
    for (let i = 0; i < 4; i++) {
      g.rotate(Math.PI / 2);
      g.fillStyle = "#8197a1";
      g.font = "bold 0.86px sans-serif";
      g.textAlign = "center";
      g.fillText("ORBIT   /   01", 0, 10.6);
    }
  }
  const tex = new T.CanvasTexture(c);
  tex.repeat.set(0.9375, 0.9375);
  tex.offset.set(0.03125, 0.03125);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createScene(canvas) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(1.75, devicePixelRatio));
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(54, 1, 0.025, 460);
  scene.background = new T.Color(0xc9e3ed);
  scene.fog = new T.FogExp2(0xcde2e4, 0.009);
  const sun = new T.DirectionalLight(0xffe6c1, 2.1);
  sun.position.set(6, 10, 5);
  scene.add(sun, new T.HemisphereLight(0xe4f6ff, 0xa9bec4, 1.65));
  function mesh(geo, mat, position, parent = scene) {
    const obj = new T.Mesh(geo, mat);
    obj.position.copy(position);
    parent.add(obj);
    return obj;
  }
  const sky = mesh(
    new T.SphereGeometry(340, 48, 32),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader:
        "varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec3 d;
   void main(){
     vec3 dir=normalize(d);
     vec3 c=mix(vec3(.86,.91,.89),vec3(.18,.50,.82),smoothstep(.0,.56,dir.y));
     float light=max(0.,dot(dir,normalize(vec3(.61,.32,-1.))));
     gl_FragColor=vec4(c+vec3(.35,.25,.13)*pow(light,18.)+vec3(1.)*smoothstep(.9987,.9989,light),1.);
     #include <colorspace_fragment>
   }`,
    }),
    v(0, 0, 0),
  );
  // Join the two surfaces at the same rim. Overlapping planes flicker at grazing FPV angles.
  const ground = mesh(new T.RingGeometry(15, 290, 128), material(0x697f82), v(0, 0, -5));
  ground.rotation.x = -Math.PI / 2;
  const orbitPad = paintPad(),
    runway = paintPad(true);
  const pad = mesh(new T.CircleGeometry(15, 128), new T.MeshBasicMaterial({ map: orbitPad }), v(0, 0, -5));
  pad.rotation.x = -Math.PI / 2;
  // Continuous faceted ridges, outside the practice area.
  let seed = 43;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let layer = 0; layer < 3; layer++) {
    const geo = new T.PlaneGeometry(1, 1, 160, 6),
      pos = geo.attributes.position;
    const peaks = Array.from(
      { length: 160 },
      (_, i) => 0.68 + 0.21 * Math.cos(i * 0.38 + layer) + 0.22 * random() + 0.1 * Math.sin(i * 0.92),
    );
    for (let i = 0; i < pos.count; i++) {
      const n = (i % 161) % 160,
        t = Math.floor(i / 161) / 6;
      const r = 65 + layer * 52 + 37 * (1 - t) + random() * 8;
      const p = radial((n * tau) / 160, r, (1 - t) * (10 + layer * 23) * peaks[n] - 1);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    geo.computeVertexNormals();
    const mat = material([0x557178, 0x6a8698, 0x8eabc0][layer], true);
    mat.side = T.DoubleSide;
    mesh(geo, mat, v(0, 0, 0));
  }
  const trees = new T.InstancedMesh(new T.ConeGeometry(1, 1, 6), material(0x274950, true), 520);
  const tree = new T.Object3D();
  for (let i = 0; i < 520; i++) {
    const h = 1 + random() * 5;
    tree.position.copy(radial(random() * tau, 39 + random() * 32, h * 0.46));
    tree.scale.set(0.2 * h, h, 0.2 * h);
    tree.rotation.y = random() * 6;
    tree.updateMatrix();
    trees.setMatrixAt(i, tree.matrix);
  }
  scene.add(trees);
  const beacon = new T.Group();
  scene.add(beacon);
  for (const [low, high, color] of [
    [0, 0.22, ink],
    [0.22, 0.35, white],
    [0.35, 1.46, orange],
    [1.46, 1.76, ink],
    [1.76, 2.24, lime],
    [2.24, 2.54, ink],
    [2.54, 3.55, orange],
    [3.55, 3.72, white],
    [3.72, 3.91, ink],
    [3.91, 4, lime],
  ]) {
    mesh(
      new T.CylinderGeometry(0.28, 0.28, high - low, 32),
      material(color, color !== lime),
      v(0, (low + high) / 2, -5),
      beacon,
    );
  }
  const shadow = mesh(
    new T.CircleGeometry(1, 32),
    new T.MeshBasicMaterial({ color: 0x0b1624, transparent: true, opacity: 0.32 }),
    v(-1.1, 0.008, -5.95),
    beacon,
  );
  shadow.rotation.order = "YXZ";
  shadow.rotation.x = -Math.PI / 2;
  shadow.rotation.y = 0.86;
  shadow.scale.set(0.29, 1.79, 1);
  const arch = new T.Group();
  scene.add(arch);
  const { distance, halfWidth, height, thickness } = gate;
  const enamel = material(orange, true);
  for (const geometry of gateBars) mesh(geometry, enamel, v(0, 0, 0), arch);
  const stripe = thickness + 0.009;
  for (const side of [-1, 1]) {
    const x = side * (halfWidth + thickness / 2);
    for (const [h, size, color] of [
      [0.2, 0.4, ink],
      [0.5, 0.1, white],
      [1.68, 0.15, ink],
      [2, 0.48, lime],
      [2.32, 0.15, ink],
      [height - 0.18, 0.36, ink],
    ]) {
      mesh(new T.BoxGeometry(stripe, size, stripe), material(color), v(x, h, -distance), arch);
    }
    for (const [offset, length, color] of [
      [0, thickness, ink],
      [0.52, 0.16, white],
      [0.83, 0.16, white],
    ]) {
      mesh(
        new T.BoxGeometry(length, stripe, stripe),
        material(color),
        v(x - side * offset, height + thickness / 2, -distance),
        arch,
      );
    }
    const shade = mesh(
      new T.PlaneGeometry(thickness, 3.3),
      shadow.material,
      v(x - 1.26, 0.009, -distance - 1.07),
      arch,
    );
    shade.rotation.order = "YXZ";
    shade.rotation.x = -Math.PI / 2;
    shade.rotation.y = 0.86;
  }
  mesh(new T.BoxGeometry(1.15, stripe, stripe), material(lime), v(0, height + thickness / 2, -distance), arch);
  mesh(
    new T.PlaneGeometry(halfWidth * 2 + thickness, thickness),
    shadow.material,
    v(-2.52, 0.009, -distance - 2.14),
    arch,
  ).rotation.x = -Math.PI / 2;
  const guide = new T.Group();
  scene.add(guide);
  const path = [];
  for (let i = 0; i < 112; i++) path.push(radial((i * tau) / 112, 5, 2), radial(((i + 0.7) * tau) / 112, 5, 2));
  guide.add(
    new T.LineSegments(new T.BufferGeometry().setFromPoints(path), new T.LineBasicMaterial({ color: 0x85ffff })),
  );
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12;
    const marker = mesh(
      new T.ShapeGeometry(
        new T.Shape([
          new T.Vector2(-0.18, -0.13),
          new T.Vector2(0.11, 0),
          new T.Vector2(-0.18, 0.13),
          new T.Vector2(-0.08, 0),
        ]),
      ),
      material(lime),
      radial(a, 5, 2),
      guide,
    );
    marker.rotation.y = a;
    marker.material.side = T.DoubleSide;
  }
  const paths = { orbit: guide };
  const cone = new T.ConeGeometry(0.095, 0.28, 8);
  const arrow = material(lime);
  function trace(group, curve, arrows) {
    const line = new T.Line(
      new T.BufferGeometry().setFromPoints(curve.getSpacedPoints(240)),
      new T.LineDashedMaterial({ color: 0x96ffff, dashSize: 0.22, gapSize: 0.11 }),
    );
    line.computeLineDistances();
    group.add(line);
    for (const t of arrows) {
      const marker = mesh(cone, arrow, curve.getPointAt(t), group);
      marker.quaternion.setFromUnitVectors(v(0, 1, 0), curve.getTangentAt(t));
    }
  }
  for (const [id, lesson] of Object.entries(lessons)) {
    if (!lesson.path) continue;
    const group = (paths[id] = new T.Group());
    scene.add(group);
    const curve = new T.CatmullRomCurve3(lesson.path.map(([s, h]) => v(0, h, -s)));
    const n = Math.ceil(curve.getLength() / 2.8);
    trace(
      group,
      curve,
      Array.from({ length: n }, (_, i) => (i + 0.6) / n),
    );
    if (id === "powerloop") continue;
    // Rotation cue around the forward axis, separate from the centre-of-mass path.
    const roll = id === "roll";
    const ring = Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * (roll ? tau - 0.32 : Math.PI);
      return v(1.08 * Math.sin(a), (roll ? 4.6 : 9) + 1.08 * Math.cos(a), -5.3);
    });
    trace(group, new T.CatmullRomCurve3(ring), roll ? [0.26, 0.75, 1] : [0.5, 1]);
  }
  const drone = new T.Group();
  scene.add(drone);
  mesh(new T.BoxGeometry(0.11, 0.08, 0.2), material(orange, true), v(0, 0, 0), drone);
  for (const x of [-1, 1]) {
    mesh(new T.BoxGeometry(0.3, 0.02, 0.025), material(ink), v(0, 0, 0), drone).rotation.y = (x * Math.PI) / 4;
    for (const z of [-1, 1]) {
      const rotor = mesh(
        new T.CylinderGeometry(0.065, 0.065, 0.012, 16),
        material(z < 0 ? lime : ink),
        v(0.09 * x, 0.022, 0.09 * z),
        drone,
      );
      rotor.material.transparent = true;
      rotor.material.opacity = 0.86;
    }
  }
  drone.scale.setScalar(1.8);
  const follow = mesh(new T.CircleGeometry(0.21, 16), shadow.material, v(0, 0.01, 0));
  follow.rotation.x = -Math.PI / 2;
  const positions = new T.BufferAttribute(new Float32Array(1500), 3);
  const tail = new T.Line(
    new T.BufferGeometry().setAttribute("position", positions),
    new T.LineBasicMaterial({ color: 0xff9a4f }),
  );
  tail.frustumCulled = false;
  scene.add(tail);
  let previous, oldView, oldGuides, oldTilt, oldCourse;
  function resize() {
    previous = null;
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  canvas.addEventListener("webglcontextrestored", () => {
    previous = null;
  });
  return ({ pose: f }, fpv, show, tilt, history, cursor, course) => {
    // A stationary field or paused replay only needs another render on a view change.
    if (course !== oldCourse) {
      oldCourse = course;
      previous = null;
      beacon.visible = course === "orbit";
      arch.visible = course === "powerloop" || course === "free";
      pad.material.map = beacon.visible ? orbitPad : runway;
      for (const path of Object.values(paths)) path.visible = false;
    }
    if (previous === f && oldView === fpv && oldGuides === show && oldTilt === tilt) return;
    previous = f;
    oldView = fpv;
    oldGuides = show;
    oldTilt = tilt;
    drone.position.fromArray(f);
    drone.quaternion.fromArray(f, 3);
    drone.visible = !fpv;
    follow.position.set(f[0], 0.011, f[2]);
    follow.visible = !fpv;
    const active = paths[course];
    if (active) {
      active.visible = show;
      for (const marker of active.children)
        marker.visible = marker.isLine || !fpv || marker.position.distanceTo(drone.position) > 1.4;
    }
    tail.visible = !fpv && show;
    if (tail.visible) {
      const n = Math.min(500, cursor);
      for (let i = 0; i < n; i++) {
        const point = history[cursor - n + i].f.pose;
        positions.setXYZ(i, point[0], point[1], point[2]);
      }
      positions.needsUpdate = true;
      tail.geometry.setDrawRange(0, n);
    }
    if (fpv) {
      camera.position.copy(drone.position);
      camera.quaternion.copy(drone.quaternion);
      camera.rotateX((tilt * Math.PI) / 180);
      camera.translateY(0.023);
      camera.translateZ(-0.07);
      camera.fov = 80;
    } else if (course === "orbit") {
      const distance = Math.max(1, Math.hypot(f[0], f[2] + 5) / 6, f[1] / 4);
      camera.position.set(7.5 * distance, 1.25 + 6.75 * distance, 11.3 * distance - 5);
      camera.lookAt(0, 1.25, -5);
      camera.fov = Math.max(51, (2 * Math.atan(0.51 / camera.aspect) * 180) / Math.PI);
    } else {
      const [y, s, range] = views[course];
      const zoom = Math.max(1, Math.hypot(f[0], f[1] - y, f[2] + s) / (range * 0.55));
      camera.position.set(range * 0.82 * zoom, y + range * 0.28 * zoom, range * 0.56 * zoom - s);
      camera.lookAt(0, y, -s);
      // Leave the launch spot clear of the controls on short screens.
      camera.fov = Math.max(
        canvas.clientHeight <= 550 ? 55 : 50,
        (2 * Math.atan(0.56 / camera.aspect) * 180) / Math.PI,
      );
    }
    sky.position.copy(camera.position);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  };
}
