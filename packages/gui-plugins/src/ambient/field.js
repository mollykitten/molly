// The live background of the Quiet design: a field of flickering characters with density clouds, and creatures made
// of the same characters. Ported as is from the design canvas (project/ascii-field.js); the behavior is unchanged.
//
//   cats   - a cat and a kitten play with a ball on the floor (they stalk, freeze, pounce, sleep, stretch);
//   whales - a whale and a calf swim freely in 2D after the cursor;
//   none   - the field only.
//
// Every creature turns the same way (turnStep): it scatters into characters, mirrors halfway and reassembles.
//
// Usage (see field.d.ts for the types):
//   const field = AsciiField.create({ canvas: () => el, options: () => ({ creature, theme, accent, field, density, creatureOpacity, font }) })
//   field.start()   // run the loop; under reduced motion it draws one still frame
//   field.stop()    // stop and release listeners
//   field.draw()    // draw one still frame
//
// Options:
//   creature         'cats' | 'whales' | 'none'
//   theme            'dark' | 'light'
//   accent           '#RRGGBB', the first color of the creatures' color flow (darkened in the light theme)
//   field            0..0.6, brightness of the field
//   density          0..1, density of the characters
//   creatureOpacity  0..1, brightness of the creatures
//   font             CSS monospace family for the characters

const holder = {}

;(function (root) {
  'use strict';

  var GL = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  var GN = GL.length;
  var CW = 7, CH = 13, FPS = 30;

  // ── color ──────────────────────────────────────────────────────────────
  function hexRgb(s, fb) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(s == null ? '' : s).trim());
    var n = m ? parseInt(m[1], 16) : (fb == null ? 0x9FE3C1 : fb);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbHex(c) {
    return '#' + c.map(function (v) { var h = Math.round(Math.max(0, Math.min(255, v))).toString(16); return h.length < 2 ? '0' + h : h; }).join('').toUpperCase();
  }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function lum(c) {
    var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function toHsl(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d > 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, s, l];
  }
  function fromHsl(h, s, l) {
    var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2, r, g, b;
    if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; } else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; } else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
  }
  // Accent for the light theme: the same hue, saturation of at least 0.42, lightness lowered
  // until the contrast with the #F6F3EE background and with white reaches 4.6.
  function readableAccent(hex, theme) {
    if (theme !== 'light') return rgbHex(hexRgb(hex));
    var c = hexRgb(hex), bg = [246, 243, 238], wh = [255, 255, 255];
    if (contrast(c, bg) >= 4.6 && contrast(c, wh) >= 4.6) return rgbHex(c);
    var hsl = toHsl(c), s = hsl[1] < 0.08 ? hsl[1] : Math.min(0.62, Math.max(0.42, hsl[1]));
    for (var l = Math.min(hsl[2], 0.6); l > 0.05; l -= 0.005) {
      var k = fromHsl(hsl[0], s, l);
      if (contrast(k, bg) >= 4.6 && contrast(k, wh) >= 4.6) return rgbHex(k);
    }
    return '#1E1C19';
  }

  var THEMES = {
    dark: { ink: [221, 215, 205], fieldMul: 1, creatureMul: 1, halo: 1 },
    light: { ink: [44, 40, 34], fieldMul: 0.72, creatureMul: 0.8, halo: 0.7 }
  };
  function buildPalette(accent, theme) {
    var acc = hexRgb(readableAccent(accent, theme));
    var stops = theme === 'light'
      ? [acc, [70, 86, 168], [166, 84, 60], [138, 106, 24]].map(function (c, i) { return i === 0 ? c : mix(c, [30, 28, 25], 0.28); })
      : [acc, [185, 196, 255], [242, 184, 160], [244, 227, 161]];
    var pal = [];
    for (var b = 0; b < 24; b++) {
      var x = b / 24 * stops.length, i0 = Math.floor(x) % stops.length, i1 = (i0 + 1) % stops.length, f = x - Math.floor(x);
      var c = mix(stops[i0], stops[i1], f);
      pal.push('rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')');
    }
    return pal;
  }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { v = +v; return isFinite(v) ? v : d; }

  function normalize(o) {
    o = o || {};
    var cr = o.creature === 'whales' || o.creature === 'none' ? o.creature : 'cats';
    return {
      creature: cr,
      theme: o.theme === 'light' ? 'light' : 'dark',
      accent: o.accent || '#9FE3C1',
      field: clamp(num(o.field, 0.11), 0, 1),
      density: clamp(num(o.density, 0.45), 0, 1),
      creatureOpacity: clamp(num(o.creatureOpacity, 0.42), 0, 1),
      font: o.font || '"JetBrains Mono", ui-monospace, monospace'
    };
  }

  // ── engine ────────────────────────────────────────────────────────────
  function Field(cfg) {
    this.getCanvas = typeof cfg.canvas === 'function' ? cfg.canvas : function () { return cfg.canvas; };
    this.getOpts = typeof cfg.options === 'function' ? cfg.options : function () { return cfg.options; };
    // The host decides about reduced motion (the OS and the app setting); without it the OS setting is read.
    this.getReduce = typeof cfg.reduce === 'function' ? cfg.reduce : null;
    this.t = 0;
    this.W = 0; this.H = 0; this.dpr = 0; this.floor = 860;
    this.hit = {};
    this.mouse = { x: -1, y: -1, at: -1e9, inside: false };
    this.prevM = { x: -1, y: -1 };
    this.mode = null; this.appear = 1;
    this.visible = true;
    this.big = null; this.kit = null; this.ball = null;
    this.wb = null; this.wc = null;
  }
  var P = Field.prototype;

  P.h2 = function (i, j) { var s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return s - Math.floor(s); };
  P.vnoise = function (x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = this.h2(xi, yi), b = this.h2(xi + 1, yi), c = this.h2(xi, yi + 1), d = this.h2(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  P.capsule = function (px, py, ax, ay, bx, by, ra, rb) {
    var vx = bx - ax, vy = by - ay;
    var ll = vx * vx + vy * vy;
    var k = ll > 0 ? ((px - ax) * vx + (py - ay) * vy) / ll : 0;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    var dx = px - ax - vx * k, dy = py - ay - vy * k;
    return Math.sqrt(dx * dx + dy * dy) - (ra + (rb - ra) * k);
  };

  // A turn without squashing: the creature scatters into characters, mirrors halfway and reassembles.
  P.turnStep = function (w, want) {
    var rate = w.tr || 0.14;
    if (w.turn > 0) {
      w.turn += rate;
      if (w.turn >= 0.5 && !w.flipped) { w.f = -w.f; w.flipped = true; }
      if (w.turn >= 1) { w.turn = 0; w.flipped = false; }
    } else if (want !== w.f) {
      w.wantN += 1;
      if (w.wantN > 7) { w.turn = rate; w.wantN = 0; }
    } else w.wantN = 0;
    var sv = Math.sin(Math.PI * w.turn);
    w.fade = 1 - 0.8 * sv;
    w.scr = 0.15 + 0.85 * sv;
  };

  // ── cats ────────────────────────────────────────────────────────────
  P.initCats = function (W) {
    var mk = function (x, L, kit) {
      return {
        x: x, y: 0, vx: 0, vy: 0, air: false, f: -1, turn: 0, wantN: 0, flipped: false, fade: 1, scr: 0.15, tilt: 0,
        gp: kit ? 0.3 : 0, walk: 0, run: 0, tp: kit ? 2.1 : 0, L: L, kit: kit,
        tail: new Float32Array(8), legs: new Float32Array(24),
        state: 'rest', timer: kit ? 1.4 : 0.6, cd: 0, bats: 0, hitBall: false,
        crouch: 0, stretch: 0, reach: 0, lie: 0, tailUp: 1, wig: 0, twitch: 0,
        by: 0, hx: 0, hy: 0, rx: 0.31, ry: 0.15, zs: [], zT: 0
      };
    };
    W = W || 1440;
    this.big = mk(W * 0.69, 280, false);
    this.kit = mk(W * 0.85, 155, true);
    this.ball = { x: W * 0.49, h: 0, vx: 0, vh: 0, rot: 0, R: 21, trail: [] };
  };
  P.kick = function (b, w, power) {
    b.vx += w.f * power * (0.8 + Math.random() * 0.4);
    b.vh += power * (0.15 + Math.random() * 0.25);
    if (b.vx > 13) b.vx = 13; if (b.vx < -13) b.vx = -13;
    if (b.vh > 7) b.vh = 7;
  };
  // Behavior: rest, stalk, freeze and wiggle, arc pounce, chase. Also sleeping and stretching.
  P.think = function (w, b, dt, W) {
    var L = w.L, R = b.R, gy = this.floor - 0.3 * L;
    var bY = this.floor - R - b.h;
    var side = w.x < b.x ? -1 : 1;
    var gx = b.x + side * (0.3 * L + R + 6);
    var cx = w.x + w.f * (0.3 * L + R * 0.6), cy = w.y + 0.3 * L - R;
    var d = Math.hypot(b.x - cx, bY - cy);
    var bs = Math.abs(b.vx);
    var facing = (b.x - w.x) * w.f > 0;
    var md = Math.hypot(this.mouse.x - w.x, this.mouse.y - w.y);
    var poked = this.mouse.inside && this.t - this.mouse.at < 0.25 && md < 0.5 * L;
    var nap = this.big.state === 'sleep';
    w.timer -= dt; w.cd -= dt;
    var speed = 0, acc = 0.15, crouch = 0, stretch = 0, reach = 0, lie = 0, tailUp = 1, wig = 0, twitch = 0;
    var go = function (st, tm) { w.state = st; if (tm !== undefined) w.timer = tm; w.bats = 0; };
    switch (w.state) {
      case 'rest':
        if (w.kit && nap) go('snuggle');
        else if (bs > 4.5 && d < 2 * L && Math.random() < 0.05) go('chase');
        else if (w.timer <= 0) {
          if (Math.random() < (w.kit ? 0.1 : 0.22)) go('sleep', (w.kit ? 8 : 10) + Math.random() * 10);
          else go('stalk');
        }
        break;
      case 'snuggle': {
        var big = this.big;
        gx = big.x - big.f * (0.42 * big.L + 0.32 * L);
        speed = 1.3; acc = 0.08;
        if (!nap) go('rest', 0.5);
        else if (Math.abs(w.x - gx) < 8) go('sleep', 99);
        break;
      }
      case 'sleep':
        lie = 1;
        if (w.kit && w.timer > 40 && !nap) w.timer = 0.5 + Math.random() * 2;
        if (w.timer <= 0 || poked || (bs > 3 && d < 0.7 * L)) go('wake', 1.8);
        break;
      case 'wake':
        lie = w.timer > 1.3 ? 0.5 : 0;
        reach = w.timer < 1.3 && w.timer > 0.3 ? 1 : 0;
        if (w.timer <= 0) go('rest', 0.4 + Math.random());
        break;
      case 'stalk':
        speed = w.kit ? 1.5 : 1.05; acc = 0.07; crouch = 0.75; tailUp = 0.45; twitch = 0.4;
        if (bs > 4.5 && d < 2.5 * L && Math.random() < 0.08) go('chase');
        else if (d < L * 0.75 && facing && w.turn === 0) go('freeze', (w.kit ? 0.5 : 0.9) + Math.random() * (w.kit ? 0.9 : 1.6));
        break;
      case 'freeze':
        crouch = 1; tailUp = 0.3; twitch = 1;
        if (w.timer < 0.5) wig = Math.sin(w.timer * 42);
        if (bs > 4.5 && d < 2.5 * L && Math.random() < 0.08) go('chase');
        else if (w.timer <= 0) {
          go('pounce');
          var v = Math.max(2, Math.min(9, (b.x - cx) * w.f / 23));
          w.vx = w.f * v; w.vy = -6.5; w.air = true; w.hitBall = false;
        }
        break;
      case 'pounce':
        stretch = w.vy < 2 ? 1 : 0.6; tailUp = 0.1;
        if (!w.hitBall && d < R + 0.14 * L) { this.kick(b, w, 7 + Math.random() * 4); w.hitBall = true; w.cd = 0.4; }
        if (!w.air) {
          if (w.hitBall && Math.random() < 0.6) go('chase');
          else if (w.hitBall) go('rest', 1.5 + Math.random() * 2.5);
          else go('stalk');
        }
        break;
      case 'chase':
        speed = w.kit ? 5.8 : 5; acc = 0.1; crouch = 0.15; tailUp = 0.15;
        if (d < R + 0.12 * L && w.cd <= 0 && facing) {
          this.kick(b, w, 2.5 + Math.random() * 2.5); w.cd = 0.6; w.bats += 1;
          if (w.bats >= (w.kit ? 2 : 1)) { if (Math.random() < 0.55) go('rest', 1.5 + Math.random() * 2.5); else go('stalk'); }
        } else if (bs < 1.2 && w.cd < -0.3) {
          if (Math.random() < 0.5) go('rest', 1.5 + Math.random() * 2.5); else go('stalk');
        }
        break;
    }
    if (w.air) {
      w.vy += 0.55; w.x += w.vx; w.y += w.vy;
      if (w.y >= gy) { w.y = gy; w.vy = 0; w.air = false; w.vx *= 0.35; }
    } else {
      var dv = gx - w.x;
      var dvx = Math.sign(dv) * speed * Math.min(1, Math.abs(dv) / 30);
      w.vx += (dvx - w.vx) * acc;
      w.x += w.vx; w.y = gy;
    }
    w.x = Math.max(L * 0.5, Math.min(W - L * 0.5, w.x));
    w.crouch += (crouch - w.crouch) * 0.15;
    w.stretch += (stretch - w.stretch) * 0.3;
    w.reach += (reach - w.reach) * 0.08;
    w.lie += (lie - w.lie) * 0.05;
    w.tailUp += (tailUp - w.tailUp) * 0.08;
    w.twitch += (twitch - w.twitch) * 0.1;
    w.wig = wig;
    var want = w.f;
    if (!w.air && w.lie < 0.1 && w.state !== 'wake') {
      if (Math.abs(w.vx) > 1.3) want = Math.sign(w.vx);
      else if (Math.abs(b.x - w.x) > 0.12 * L && w.state !== 'snuggle') want = Math.sign(b.x - w.x);
    }
    this.turnStep(w, want);
    var tilt = w.air ? Math.max(-0.3, Math.min(0.3, w.vy * 0.045)) : 0.1 * w.reach;
    w.tilt += (tilt - w.tilt) * 0.2;
    var sp = Math.abs(w.vx);
    w.walk += ((w.air ? 0 : Math.min(1, sp / 0.6)) - w.walk) * 0.2;
    w.run += ((sp > 3.2 ? 1 : 0) - w.run) * 0.12;
    if (!w.air) w.gp += sp / (L * (0.2667 + 0.2667 * w.run));
    // z-z-z above the sleeper
    if (w.lie > 0.85) {
      w.zT -= dt;
      if (w.zT <= 0) { w.zT = 1.3; w.zs.push({ x: w.x + w.f * 0.3 * L, y: w.y - 0.08 * L, age: 0, f: w.f }); }
    }
    for (var zi = 0; zi < w.zs.length; zi++) { var z = w.zs[zi]; z.age += dt; z.x += z.f * 0.45 + Math.sin(z.age * 2.5) * 0.35; z.y -= 0.7; }
    while (w.zs.length && w.zs[0].age > 3.2) w.zs.shift();
  };
  P.ballStep = function (b, W, mOn) {
    var bY = this.floor - b.R - b.h;
    if (mOn && this.prevM.x >= 0) {
      var mvx = this.mouse.x - this.prevM.x, mvy = this.mouse.y - this.prevM.y;
      if (Math.hypot(this.mouse.x - b.x, this.mouse.y - bY) < b.R + 28 && Math.hypot(mvx, mvy) > 1) {
        b.vx += mvx * 0.35;
        if (mvy < -2 && b.h < 1) b.vh = Math.min(8, -mvy * 0.5);
        if (b.vx > 14) b.vx = 14; if (b.vx < -14) b.vx = -14;
      }
    }
    this.prevM.x = this.mouse.x; this.prevM.y = this.mouse.y;
    b.x += b.vx;
    b.vh -= 0.5; b.h += b.vh;
    if (b.h <= 0) { b.h = 0; b.vh = b.vh < -2 ? -b.vh * 0.45 : 0; b.vx *= 0.96; } else b.vx *= 0.995;
    var x0 = b.R + 12, x1 = W - b.R - 12;
    if (b.x < x0) { b.x = x0; b.vx = Math.abs(b.vx) * 0.7; }
    if (b.x > x1) { b.x = x1; b.vx = -Math.abs(b.vx) * 0.7; }
    b.rot += b.vx / b.R;
    var fy = this.floor - 3;
    var tr = b.trail, last = tr[tr.length - 1];
    if (!last || Math.abs(b.x - last.x) > 9) tr.push({ x: b.x, y: fy });
    var len = 0;
    for (var k = tr.length - 1; k > 0; k--) len += Math.abs(tr[k].x - tr[k - 1].x);
    while (tr.length > 2 && len > this.big.L * 1.1) { len -= Math.abs(tr[1].x - tr[0].x); tr.shift(); }
  };
  // Pose per frame: body, head, tail and legs in fractions of L. The stride follows the distance traveled, so the paws do not slide.
  P.prepCat = function (w, t) {
    var c = w.crouch, s = w.stretch, rc = w.reach, lie = w.lie, run = w.run, wk = w.walk;
    var ph2 = w.gp * 2 * Math.PI;
    var by = -0.07 * c - 0.16 * lie - 0.05 * rc + 0.012 * Math.sin(2 * ph2) * wk * (1 - run);
    w.by = by;
    w.hx = 0.02 * c + 0.06 * s + 0.06 * rc - 0.04 * lie;
    w.hy = -0.09 * c - 0.02 * s - 0.12 * rc - 0.28 * lie + 0.008 * Math.sin(2 * ph2 + 0.8) * wk;
    w.rx = 0.31 + 0.06 * s + 0.04 * run * (0.5 + 0.5 * Math.sin(ph2)) + 0.02 * lie;
    w.ry = 0.15 + 0.012 * Math.sin(t * 2.1) * lie - 0.015 * rc;
    var A = (0.08 + 0.08 * run) * wk * (1 - s), LIFT = (0.05 + 0.04 * run) * wk * (1 - s);
    // LF, RF (far), LH, RH (far)
    var OFF = run > 0.5 ? [0, 0.1, 0.5, 0.6] : [0.25, 0.75, 0, 0.5];
    var HIP = [0.2, 0.23, -0.2, -0.17];
    for (var i = 0; i < 4; i++) {
      var front = i < 2;
      var q = ((w.gp + OFF[i]) % 1 + 1) % 1;
      var off, lift;
      if (q < 0.6) { off = A - 2 * A * (q / 0.6); lift = 0; }
      else { var u = (q - 0.6) / 0.4; off = -A + 2 * A * u * u * (3 - 2 * u); lift = Math.sin(Math.PI * u) * LIFT; }
      var hipX = HIP[i] + (front ? 0 : w.wig * 0.025);
      var hipY = (front ? -0.04 - 0.05 * rc : -0.02) + by;
      var fx = hipX + off + (front ? 0.17 * s + 0.17 * rc : -0.17 * s - 0.02);
      var fy = -0.3 + lift + 0.07 * s;
      fx += (hipX + (front ? 0.08 : -0.02) - fx) * lie;
      fy += (hipY - 0.05 - fy) * lie;
      var kx = (hipX + fx) / 2 + (front ? 0.01 : -0.07 - 0.05 * c), ky = (hipY + fy) / 2 + (front ? 0 : -0.01);
      var o = i * 6;
      w.legs[o] = hipX; w.legs[o + 1] = hipY; w.legs[o + 2] = kx; w.legs[o + 3] = ky; w.legs[o + 4] = fx; w.legs[o + 5] = fy;
    }
    var up = w.tailUp, cy = by, fq = 1.5 + 5 * w.twitch;
    var WX = [-0.3, -0.37, -0.15, 0.13], WY = [-0.18, -0.27, -0.3, -0.29];
    for (var k = 0; k < 4; k++) {
      var s2 = k / 3;
      var sway = Math.sin(t * fq + w.tp - s2 * 2.2) * (0.06 + 0.03 * w.twitch) * s2 * s2;
      var xu = -0.27 - 0.2 * s2 + 0.1 * s2 * s2, yu = 0.04 + 0.44 * s2 * s2;
      var xb = -0.27 - 0.42 * s2, yb = 0.04 + 0.06 * s2 - 0.05 * s2 * s2;
      var nx = xb + (xu - xb) * up + w.wig * 0.02, ny = yb + (yu - yb) * up + cy + sway;
      var wx = WX[k] + (k === 3 ? Math.sin(t * 0.9 + w.tp) * 0.015 : 0), wy = WY[k];
      w.tail[k * 2] = nx + (wx - nx) * lie;
      w.tail[k * 2 + 1] = ny + (wy - ny) * lie;
    }
  };
  P.catAt = function (w, px, py, hit, t) {
    var L = w.L, dx = px - w.x, dy = py - w.y;
    if (dx > L * 0.9 || dx < -L * 0.9 || dy > L * 0.42 || dy < -L * 0.62) return false;
    var fs = w.f;
    var ca = Math.cos(w.tilt), sa = Math.sin(w.tilt);
    var X = (dx * fs * ca + dy * sa) / L;
    var Y = (dx * fs * sa - dy * ca) / L;
    if (X < -0.72 || X > 0.85 || Y < -0.4 || Y > 0.6) return false;
    var by = w.by, hx = w.hx, hy = w.hy, wg = w.wig * 0.025;
    var hr = w.kit ? 0.16 : 0.14;
    var E, q;
    { var ex0 = (X - wg * 0.5) / w.rx, ey0 = (Y - by) / w.ry; E = (Math.sqrt(ex0 * ex0 + ey0 * ey0) - 1) * w.ry; }
    q = this.capsule(X, Y, 0.18, 0.02 + by, 0.32 + hx, 0.13 + hy, 0.11, 0.1); if (q < E) E = q;
    q = Math.hypot(X - 0.4 - hx, Y - 0.2 - hy) - hr; if (q < E) E = q;
    q = Math.hypot(X - 0.51 - hx, Y - 0.15 - hy) - 0.065; if (q < E) E = q;
    q = this.capsule(X, Y, 0.31 + hx, 0.28 + hy, 0.29 + hx, 0.43 + hy, 0.065, 0.006); if (q < E) E = q;
    q = this.capsule(X, Y, 0.46 + hx, 0.29 + hy, 0.5 + hx, 0.43 + hy, 0.065, 0.006); if (q < E) E = q;
    var T = w.tail;
    for (var k = 0; k < 6; k += 2) {
      q = this.capsule(X, Y, T[k], T[k + 1], T[k + 2], T[k + 3], 0.045 - k * 0.003, 0.04 - k * 0.003);
      if (q < E) E = q;
    }
    var Lg = w.legs;
    var Ef = 1;
    for (var i = 0; i < 4; i++) {
      var o = i * 6, front = i < 2, r0 = front ? 0.05 : 0.07, r1 = front ? 0.042 : 0.04;
      var d1 = this.capsule(X, Y, Lg[o], Lg[o + 1], Lg[o + 2], Lg[o + 3], r0, r1);
      var d2 = this.capsule(X, Y, Lg[o + 2], Lg[o + 3], Lg[o + 4], Lg[o + 5], r1, 0.036);
      if (d2 < d1) d1 = d2;
      if (i % 2 === 0) { if (d1 < E) E = d1; } else if (d1 < Ef) Ef = d1;
    }
    var dim = 1;
    if (E >= 0 && Ef < 0) { E = Ef; dim = 0.5; }
    if (E >= 0) {
      var wh = Math.min(
        this.capsule(X, Y, 0.55 + hx, 0.14 + hy, 0.72 + hx, 0.17 + hy, 0.018, 0.012),
        this.capsule(X, Y, 0.55 + hx, 0.11 + hy, 0.72 + hx, 0.07 + hy, 0.018, 0.012));
      if (wh < 0) { E = -0.001; dim = 0.45; }
    }
    if (E > 0.04) return false;
    hit.E = E; hit.X = X; hit.Y = Y; hit.dim = dim;
    var ex = X - 0.45 - hx, ey = Y - 0.22 - hy, er = w.kit ? 0.035 : 0.024;
    var inEye = ex * ex + ey * ey < er * er;
    var closed = w.lie > 0.5 || ((t + w.tp * 3) % 4.3) < 0.13;
    hit.eye = inEye && !closed;
    if (inEye && closed) hit.dim = 0.3;
    if (Math.hypot(X - 0.575 - hx, Y - 0.165 - hy) < 0.02) hit.dim = 0.4;
    return true;
  };

  // ── whales ──────────────────────────────────────────────────────────────
  P.initWhales = function (W, H) {
    W = W || 1440; H = H || 900;
    var mk = function (x, y, f, ph) {
      return { x: x, y: y, vx: 0, vy: 0, f: f, tilt: 0, ph: ph, L: 300, turn: 0, wantN: 0, flipped: false, fade: 1, scr: 0.15, tr: 0.09, ca: 1, sa: 0 };
    };
    this.wb = mk(W * 0.55, H * 0.58, -1, 0);
    this.wc = mk(W * 0.55 + 0.62 * 300, H * 0.58 + 0.26 * 300, -1, 1.7);
  };
  P.steer = function (w, tx, ty, max) {
    var dvx = (tx - w.x) * 0.03, dvy = (ty - w.y) * 0.03;
    var sp = Math.hypot(dvx, dvy);
    if (sp > max) { dvx *= max / sp; dvy *= max / sp; }
    w.vx += (dvx - w.vx) * 0.05;
    w.vy += (dvy - w.vy) * 0.05;
    w.x += w.vx; w.y += w.vy;
    this.turnStep(w, Math.abs(w.vx) > 0.6 ? (w.vx > 0 ? 1 : -1) : w.f);
    var tilt = Math.max(-0.4, Math.min(0.4, w.vy / (Math.abs(w.vx) + 1.6) * 0.8));
    w.tilt += (tilt - w.tilt) * 0.07;
    w.ph += 0.08 + Math.hypot(w.vx, w.vy) * 0.05;   // wave phase along the body
  };
  P.whaleSizes = function (W, H) {
    var L = clamp(W * 0.32, 260, 460);
    L = Math.max(120, Math.min(L, H * 0.5));
    this.wb.L = L; this.wc.L = L * 0.48;
  };
  P.whaleStep = function (W, H, mOn) {
    var t = this.t, b = this.wb, c = this.wc, L = b.L, tx, ty;
    if (mOn) { tx = this.mouse.x + Math.cos(t * 0.33) * L * 0.45; ty = this.mouse.y + Math.sin(t * 0.47) * L * 0.14; }
    else { tx = W * 0.55 + Math.sin(t * 0.11) * W * 0.3; ty = H * 0.58 + Math.sin(t * 0.19 + 1) * H * 0.18; }
    tx = clamp(tx, L * 0.3, Math.max(L * 0.3, W - L * 0.3));
    ty = clamp(ty, L * 0.25, Math.max(L * 0.25, H - L * 0.25));
    this.steer(b, tx, ty, 4.2);
    this.steer(c, b.x - b.f * b.L * 0.62, b.y + b.L * 0.26, 4.8);
  };
  // u runs from the head (0) to the tail (1..1.23), v is up, all in fractions of the length L. Returns true when the cell is in the whale zone.
  P.whaleAt = function (w, px, py, hit) {
    var L = w.L, dx = px - w.x, dy = py - w.y;
    if (dx > L * 0.8 || dx < -L * 0.8 || dy > L * 0.55 || dy < -L * 0.55) return false;
    var fs = w.f, ca = w.ca, sa = w.sa;
    var along = dx * fs * ca + dy * sa;
    var up = dx * fs * sa - dy * ca;
    var u = 0.5 - along / L;
    if (u < -0.04 || u > 1.27) return false;
    var uc = u < 0 ? 0 : u > 1.25 ? 1.25 : u;
    var v = up / L - 0.03 * Math.sin(uc * 5.2 - w.ph) * uc * uc;     // wave toward the tail
    var cl = -0.022 * Math.sin(Math.PI * (u < 0 ? 0 : u > 1 ? 1 : u));
    var vv = v - cl;
    var h = -1;
    if (u >= 0 && u < 0.25) { var q = (0.25 - u) / 0.25; h = 0.18 * Math.sqrt(Math.max(0, 1 - q * q)); }
    else if (u >= 0.25 && u <= 1) { var s0 = (u - 0.25) / 0.75; h = 0.162 * Math.pow(1 - s0, 1.7) + 0.018; }
    var E = h < 0 ? 1 : Math.abs(vv) - h;
    if (u > 0.95) {                                                     // forked tail
      var t2 = (u - 0.95) / 0.28, av = Math.abs(vv);
      var s = 0.22 * Math.pow(t2, 0.75);
      var fe = Math.max(av - s, (t2 - (0.62 + 0.38 * Math.min(1, av / 0.22))) * 0.25);
      if (fe < E) E = fe;
    }
    var fin = this.capsule(u, vv, 0.3, -0.11, 0.48, -0.25, 0.038, 0.01); if (fin < E) E = fin;   // pectoral fin
    var dor = this.capsule(u, vv, 0.6, 0.06, 0.7, 0.1, 0.02, 0.004); if (dor < E) E = dor;       // dorsal fin
    if (E > 0.07) return false;
    hit.E = E; hit.u = u; hit.vv = vv; hit.h = Math.max(h, 0.02);
    var ex = u - 0.14, ey = vv - 0.03, er = L < 300 ? 0.024 : 0.016;
    hit.eye = ex * ex + ey * ey < er * er;                              // eye: an empty cell
    hit.mouth = this.capsule(u, vv, 0.01, -0.02, 0.2, -0.06, 0.006, 0.006) < 0;
    hit.pleat = u > 0.06 && u < 0.5 && vv < -0.07 && (((vv * 24) % 1) + 1) % 1 < 0.4;  // throat pleats
    return true;
  };

  // ── frame ──────────────────────────────────────────────────────────────
  // The host may recreate the <canvas>: a new node means a buffer resize and a new visibility subscription.
  P.track = function (cv) {
    if (!cv || cv === this.el) return;
    this.el = cv;
    this.W = 0;
    this.visible = true;
    if (this.io) { try { this.io.disconnect(); this.io.observe(cv); } catch (err) {} }
  };
  P.frame = function (animate) {
    var cv = this.getCanvas();
    if (!cv) return;
    this.track(cv);
    var W = cv.offsetWidth, H = cv.offsetHeight;
    if (!W || !H) return;
    var dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    if (W !== this.W || H !== this.H || dpr !== this.dpr) {
      this.W = W; this.H = H; this.dpr = dpr;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      this.cols = Math.ceil(W / CW); this.rows = Math.ceil(H / CH);
      var n0 = this.cols * this.rows;
      this.glyph = new Uint8Array(n0);
      this.phase = new Float32Array(n0);
      this.wI = new Int32Array(n0); this.wA = new Float32Array(n0); this.wC = new Uint8Array(n0);
      for (var i0 = 0; i0 < n0; i0++) { this.glyph[i0] = (Math.random() * GN) | 0; this.phase[i0] = Math.random() * 6.283; }
    }
    var o = normalize(this.getOpts());
    var th = THEMES[o.theme];
    var pk = o.accent + '|' + o.theme;
    if (this._pk !== pk) { this._pk = pk; this.pal = buildPalette(o.accent, o.theme); this.inkCss = 'rgb(' + th.ink.join(',') + ')'; }
    var mode = o.creature;
    if (mode !== this.mode) {
      this.mode = mode;
      this.appear = this.t > 0 ? 0 : 1;
      if (mode === 'cats' && !this.big) this.initCats(W);
      if (mode === 'whales') this.initWhales(W, H);
    }
    if (animate) this.appear = Math.min(1, this.appear + 1 / (FPS * 0.9));
    else this.appear = 1;
    var field = o.field * th.fieldMul, density = o.density;
    var cop = o.creatureOpacity * th.creatureMul * this.appear;
    var catsOn = mode === 'cats', whalesOn = mode === 'whales';

    var big = this.big, kit = this.kit, ball = this.ball;
    if (catsOn) {
      big.L = Math.max(120, Math.min(Math.max(200, Math.min(290, W * 0.2)), H * 0.34));
      kit.L = big.L * 0.55; ball.R = big.L * 0.075;
    }
    if (whalesOn) this.whaleSizes(W, H);
    this.floor = H - 30;
    var mOn = this.mouse.inside && this.mouse.x >= 0 && this.t - this.mouse.at < 6;
    if (animate) {
      this.t += 1 / FPS;
      if (catsOn) {
        this.ballStep(ball, W, mOn);
        this.think(big, ball, 1 / FPS, W);
        this.think(kit, ball, 1 / FPS, W);
      } else if (whalesOn) {
        this.whaleStep(W, H, mOn);
      }
    }
    var t = this.t;
    if (catsOn) {
      for (var ci = 0; ci < 2; ci++) { var cw = ci ? kit : big; if (!cw.air) cw.y = this.floor - 0.3 * cw.L; }
      this.prepCat(big, t); this.prepCat(kit, t);
    }
    var whales = whalesOn ? [this.wc, this.wb] : [];
    for (var wi = 0; wi < whales.length; wi++) { whales[wi].ca = Math.cos(whales[wi].tilt); whales[wi].sa = Math.sin(whales[wi].tilt); }

    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = '11px ' + o.font;
    ctx.textBaseline = 'top';
    ctx.fillStyle = this.inkCss;
    var cols = this.cols, rows = this.rows, G = this.glyph, PH = this.phase;
    var n = cols * rows;
    if (animate) { var kk = (n * 0.025) | 0; for (var ri = 0; ri < kk; ri++) G[(Math.random() * n) | 0] = (Math.random() * GN) | 0; }
    var thr = 0.66 - density * 0.36;
    var mx = this.mouse.x, my = this.mouse.y;
    var cats = catsOn ? [kit, big] : [];
    var hit = this.hit;
    var R = catsOn ? ball.R : 0, bY = catsOn ? this.floor - R - ball.h : 0;
    var cr = catsOn ? Math.cos(ball.rot) : 1, sr = catsOn ? Math.sin(ball.rot) : 0;
    var tr = catsOn ? ball.trail : [];
    var qx0 = 1e9, qy0 = 1e9, qx1 = -1e9, qy1 = -1e9;
    for (var pi = 0; pi < tr.length; pi++) { var pt = tr[pi]; if (pt.x < qx0) qx0 = pt.x; if (pt.x > qx1) qx1 = pt.x; if (pt.y < qy0) qy0 = pt.y; if (pt.y > qy1) qy1 = pt.y; }
    qx0 -= 8; qy0 -= 8; qx1 += 8; qy1 += 8;
    var wn = 0, wI = this.wI, wA = this.wA, wC = this.wC;
    var halo = th.halo;
    for (var r = 0; r < rows; r++) {
      var py = r * CH + CH * 0.5;
      for (var c = 0; c < cols; c++) {
        var i = r * cols + c;
        var px = c * CW + CW * 0.5;
        if (catsOn) {
          var bdx = px - ball.x, bdy = py - bY;
          if (bdx * bdx + bdy * bdy < R * R) {
            var s1 = (bdx * cr + bdy * sr) / (R * 0.45), f1 = s1 - Math.floor(s1);
            var blt = 0.6 + 0.4 * Math.max(0, Math.min(1, 0.5 - bdy / (2 * R)));
            var ba = Math.min(1, cop * 1.3) * blt * (f1 < 0.4 ? 0.5 : 1);
            wI[wn] = i; wA[wn] = ba > 1 ? 1 : ba; wC[wn] = f1 < 0.4 ? 21 : 0; wn++;
            if (animate && Math.random() < 0.2) G[i] = (Math.random() * GN) | 0;
            continue;
          }
        }
        var nz = 0.62 * this.vnoise(c * 0.045 + t * 0.12, r * 0.085 - t * 0.03) + 0.38 * this.vnoise(c * 0.095 + 5.2 - t * 0.05, r * 0.18 + 1.3);
        var a = nz <= thr ? 0 : nz >= thr + 0.2 ? 1 : ((nz - thr) / 0.2) * ((nz - thr) / 0.2) * (3 - 2 * (nz - thr) / 0.2);
        if (mOn) {
          var d = Math.hypot(px - mx, py - my);
          if (d < 100) {
            var k = 1 - d / 100;
            a = Math.max(a, 0.1 * k) * (1 + 0.7 * k);
            if (animate && Math.random() < 0.1 * k) G[i] = (Math.random() * GN) | 0;
          }
        }
        var baseA = a > 0.02 ? field * (0.3 + 0.7 * a) * (0.8 + 0.2 * Math.sin(t * 1.7 + PH[i])) : 0;
        var wa = 0, wp = 0, eye = false, ck;
        for (ck = 0; ck < cats.length; ck++) {
          if (!this.catAt(cats[ck], px, py, hit, t)) continue;
          if (hit.E < 0) {
            if (hit.eye) { eye = true; break; }
            var lt = Math.max(0, Math.min(1, 0.5 + (hit.Y - cats[ck].by) / 0.6));
            var rimx = (hit.E + 0.03) / 0.03;
            var rim = rimx <= 0 ? 0 : rimx * rimx * (3 - 2 * rimx);
            var al = cop * (0.4 + 0.35 * lt + 0.25 * rim) * hit.dim * cats[ck].fade;
            if (al > wa) { wa = al; wp = hit.X * 0.8 - hit.Y * 1.2 + t * 0.05 + ck * 0.37; }
            var sc = cats[ck].lie > 0.8 ? 0.04 : cats[ck].scr;
            if (animate && Math.random() < sc) G[i] = (Math.random() * GN) | 0;
          } else {
            baseA *= 1 + 0.6 * halo * (1 - hit.E / 0.04);
          }
        }
        if (!eye) {
          for (ck = 0; ck < whales.length; ck++) {
            var w = whales[ck];
            if (!this.whaleAt(w, px, py, hit)) continue;
            if (hit.E < 0) {
              if (hit.eye) { eye = true; break; }
              var wlt = clamp(0.5 + hit.vv / (2 * hit.h), 0, 1);
              var wr = clamp((hit.E + 0.035) / 0.035, 0, 1);
              var wrim = wr * wr * (3 - 2 * wr);
              var wal = cop * (0.34 + 0.36 * wlt + 0.3 * wrim) * w.fade;
              if (hit.mouth) wal *= 0.25; else if (hit.pleat) wal *= 0.6;
              if (wal > wa) { wa = wal; wp = hit.u * 0.6 - hit.vv * 1.4 + t * 0.05 + ck * 0.37; }
              if (animate && Math.random() < Math.max(0.2, w.scr)) G[i] = (Math.random() * GN) | 0;
            } else {
              baseA *= 1 + 0.35 * halo * (1 - hit.E / 0.07);
            }
          }
        }
        if (eye) continue;
        if (wa > 0.01) { wI[wn] = i; wA[wn] = wa > 1 ? 1 : wa; wC[wn] = Math.floor((wp - Math.floor(wp)) * 24) % 24; wn++; continue; }
        if (tr.length > 1 && px > qx0 && px < qx1 && py > qy0 && py < qy1) {
          var thl = -1;
          for (var tk = tr.length - 1; tk > 0; tk--) {
            if (this.capsule(px, py, tr[tk].x, tr[tk].y, tr[tk - 1].x, tr[tk - 1].y, 4.5, 4.5) < 0) { thl = tk / tr.length; break; }
          }
          if (thl >= 0) { var ta = cop * 0.75 * (0.3 + 0.7 * thl); wI[wn] = i; wA[wn] = ta > 1 ? 1 : ta; wC[wn] = 0; wn++; continue; }
        }
        if (baseA > 0.01) {
          ctx.globalAlpha = baseA > 1 ? 1 : baseA;
          ctx.fillText(GL[G[i]], c * CW, r * CH);
        }
      }
    }
    for (var b = 0; b < 24 && wn; b++) {
      ctx.fillStyle = this.pal[b];
      for (var j = 0; j < wn; j++) {
        if (wC[j] !== b) continue;
        var ii = wI[j], rr = (ii / cols) | 0, cc = ii - rr * cols;
        ctx.globalAlpha = wA[j];
        ctx.fillText(GL[G[ii]], cc * CW, rr * CH);
      }
    }
    if (catsOn) {
      ctx.fillStyle = this.pal[0];
      for (var zc = 0; zc < cats.length; zc++) {
        var zw = cats[zc];
        for (var zi = 0; zi < zw.zs.length; zi++) {
          var z = zw.zs[zi];
          var size = (zw.kit ? 9 : 11) + z.age * 3;
          ctx.font = size.toFixed(1) + 'px ' + o.font;
          ctx.globalAlpha = Math.min(1, cop * 1.6) * Math.min(1, z.age * 2) * Math.max(0, 1 - z.age / 3.2);
          ctx.fillText(z.age > 1.4 ? 'Z' : 'z', z.x, z.y);
        }
      }
    }
    ctx.globalAlpha = 1;
    this.lastCells = wn;
  };

  // ── browser lifecycle ────────────────────────────────────────
  P.start = function () {
    if (this.running) return;
    this.running = true;
    var self = this;
    this.onMove = function (e) {
      var cv = self.getCanvas();
      if (!cv) return;
      var r = cv.getBoundingClientRect();
      var s = cv.offsetWidth ? r.width / cv.offsetWidth : 1;
      if (!s) s = 1;
      var x = (e.clientX - r.left) / s, y = (e.clientY - r.top) / s;
      self.mouse.x = x; self.mouse.y = y;
      self.mouse.inside = x > -40 && y > -40 && x < cv.offsetWidth + 40 && y < cv.offsetHeight + 40;
      self.mouse.at = self.t;
    };
    window.addEventListener('mousemove', this.onMove);
    this.reduce = this.getReduce ? !!this.getReduce() : !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var once = function () { if (self.running) self.frame(false); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(once);
    this.tm = setTimeout(once, 300);
    once();
    // Nothing is computed while the canvas is off screen.
    try {
      var cv0 = this.getCanvas();
      if (cv0 && typeof IntersectionObserver !== 'undefined') {
        this.io = new IntersectionObserver(function (es) {
          for (var k = 0; k < es.length; k++) if (es[k].target === self.el) self.visible = es[k].isIntersecting;
        });
        this.io.observe(cv0);
      }
    } catch (err) { this.visible = true; }
    if (this.reduce) return;
    var last = 0;
    var loop = function (ts) {
      self.raf = requestAnimationFrame(loop);
      if (ts - last < 1000 / FPS - 0.5) return;
      last = ts;
      self.track(self.getCanvas());
      if (!self.visible || document.hidden) return;
      self.frame(true);
    };
    this.raf = requestAnimationFrame(loop);
  };
  P.stop = function () {
    this.running = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.tm) clearTimeout(this.tm);
    if (this.io) { try { this.io.disconnect(); } catch (err) {} this.io = null; }
    if (this.onMove) window.removeEventListener('mousemove', this.onMove);
  };
  P.draw = function () { this.frame(false); };

  var api = {
    version: 1,
    create: function (cfg) { return new Field(cfg || {}); },
    readableAccent: readableAccent,
    contrast: function (a, b) { return contrast(hexRgb(a), hexRgb(b)); },
    Field: Field
  };
  root.AsciiField = api;
})(holder)

export const AsciiField = holder.AsciiField
