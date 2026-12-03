/* Не попадаю — веб-синтезатор. Web Audio, без библиотек.
   Мелодию «поёт» синтезатор гласными. Фейдер решает, сколько машина исправляет. */
(() => {
const $ = (id) => document.getElementById(id);
const BPM = 140, STEP = 60 / BPM / 2;            // восьмая
const BARS = 64, STEPS_PER_BAR = 8, TOTAL = BARS * STEPS_PER_BAR;
const _ = null;
// мелодия оригинала: 8 тактов по 8 восьмых (MIDI), повторяется на каждую строку
const MEL = [
  67,67,69,71,_,71,69,67,  64,_,64,66,67,_,_,_,
  67,67,69,71,_,74,72,71,  69,_,_,_,_,_,_,_,
  72,72,71,69,_,67,69,71,  67,_,64,_,66,67,66,64,
  62,64,66,67,_,69,71,_,   64,_,_,_,_,_,_,_ ];
const CHORDS = [[52,55,59],[48,52,55],[55,59,62],[50,54,57],[57,60,64],[52,55,59],[50,54,57],[52,55,59]]; // Em C G D Am Em D Em
const BASS = [40,36,43,38,45,40,38,40];
const LYR = ['я пою твою песню наизусть','каждое слово знаю как своё','машина считает, где я не там','ровно, ровно, ещё ровней',
  'сто баллов, и в комнате тишина','я беру эту ноту чуть выше','мимо, мимо, но это я','песня теперь звучит как моя'];
const SCENES = [['01','1–12','пой со мной',1,12],['02','13–28','машина ведёт',13,28],['03','29–36','сто баллов',29,36],['04','37–52','первая фальшь',37,52],['05','53–64','песня оживает',53,64]];
const VOICES = [
  {id:'voice',name:'голос',role:'01 / мелодия',r:'автотюн до ноты, вибрато off',o:'плывёт на четверть тона, дыхание',k:1},
  {id:'keys',name:'минус',role:'02 / аккорды',r:'midi-пианино строго по сетке',o:'расстроенное пианино, чуть раньше',k:.85},
  {id:'bass',name:'пол',role:'03 / бас',r:'синт-бас, квантайз 100%',o:'бас отстаёт, гудит комната',k:.7},
  {id:'tamb',name:'бубен',role:'04 / ритм',r:'метроном, одна громкость',o:'свинг, руки, случайные акценты',k:.9}];
const ROTS = [-1.6,1.2,-.6,1.8];

// ---------- состояние
let ctx, master, rec, revSend, room, busy = false, playing = false, step = 0, nextTime = 0, timer = null, startAt = 0;
let t = .1;                         // 0 = правильно, 1 = по-своему
const mute = {}, solo = {};
let errAcc = 0, errN = 0, score = 99;
const trail = [];                   // [время, midi] для линии голоса
let livePitch = null;
const rnd = (a) => (Math.random() * 2 - 1) * a;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------- аудио
function makeIR(c, sec, decay) {
  const len = c.sampleRate * sec, b = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
  return b;
}
function initAudio() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = .8;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
  master.connect(comp); comp.connect(ctx.destination);
  window.__npOut = comp;                          // для записи скринкаста
  const conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, 2.4, 2.6);
  revSend = ctx.createGain(); revSend.gain.value = 0; revSend.connect(conv); conv.connect(master);
  // гул комнаты: низкий шум, слышен только «по-своему»
  const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0);
  let last = 0; for (let i = 0; i < nd.length; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; nd[i] = last * 3; }
  const ns = ctx.createBufferSource(); ns.buffer = nb; ns.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180;
  room = ctx.createGain(); room.gain.value = 0; ns.connect(lp); lp.connect(room); room.connect(master); ns.start();
}
function audible(id) { const anySolo = Object.values(solo).some(Boolean); return anySolo ? !!solo[id] : !mute[id]; }
function out(node, dry, wet) { const g = ctx.createGain(); g.gain.value = dry; node.connect(g); g.connect(master); const s = ctx.createGain(); s.gain.value = wet; node.connect(s); s.connect(revSend); }
let noiseBuf;
function noise() { if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } const s = ctx.createBufferSource(); s.buffer = noiseBuf; return s; }

// голос: пила + квадрат через два формантных фильтра (гласные)
const VOWELS = [[800, 1150], [450, 800], [350, 2000], [600, 1040]]; // а о и э
function sing(time, midi, dur, vowelIdx) {
  if (!audible('voice')) return;
  const own = t;
  // «ты» всегда чуть мимо: случайная ошибка высоты и времени
  const errC = rnd(38) + (Math.random() < .12 ? (Math.random() < .5 ? -100 : 100) : 0);
  const errT = rnd(.045);
  const keep = own;                                   // сколько ошибки машина оставляет
  const cents = errC * keep, late = Math.max(0, errT * keep + .02 * keep);
  const tt = time + late;
  const f = mtof(midi) * Math.pow(2, cents / 1200);
  const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(); o1.type = 'sawtooth'; o2.type = 'square';
  o1.frequency.setValueAtTime(f * (1 - .03 * own), tt); o1.frequency.linearRampToValueAtTime(f, tt + .02 + .09 * own); // подъезд снизу
  o2.frequency.value = f; o2.detune.value = 6 + 10 * own;
  const vib = ctx.createOscillator(), vg = ctx.createGain(); vib.frequency.value = 5.4; vg.gain.value = f * .012 * own; vib.connect(vg); vg.connect(o1.frequency); vg.connect(o2.frequency);
  const mix = ctx.createGain(); mix.gain.value = .5; o1.connect(mix); const g2 = ctx.createGain(); g2.gain.value = .25; o2.connect(g2); g2.connect(mix);
  const [fa, fb] = VOWELS[vowelIdx % VOWELS.length];
  const b1 = ctx.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = fa; b1.Q.value = 7;
  const b2 = ctx.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = fb; b2.Q.value = 9;
  const env = ctx.createGain(); env.gain.value = 0;
  mix.connect(b1); mix.connect(b2); b1.connect(env); b2.connect(env);
  // дыхание
  const br = noise(), bf = ctx.createBiquadFilter(); bf.type = 'bandpass'; bf.frequency.value = 2400; bf.Q.value = 1; const bg = ctx.createGain(); bg.gain.value = .0001;
  br.connect(bf); bf.connect(bg); bg.connect(env);
  bg.gain.setValueAtTime(.0001, tt); bg.gain.linearRampToValueAtTime(.35 * own, tt + .03); bg.gain.linearRampToValueAtTime(.05 * own, tt + .15);
  const peak = 1.3 * (1 - own * .2 + rnd(.25) * own);
  env.gain.setValueAtTime(0, tt); env.gain.linearRampToValueAtTime(peak, tt + .015 + .03 * own);
  env.gain.setValueAtTime(peak * .85, tt + dur * .8); env.gain.linearRampToValueAtTime(0, tt + dur);
  out(env, 1, .1 + .5 * own);
  [o1, o2, vib, br].forEach((n) => { n.start(tt); n.stop(tt + dur + .05); });
  // для экрана и баллов
  const err = Math.abs(cents) / 50 + Math.abs(late) / .05;
  errAcc = errAcc * .85 + err * .15; errN++;
  trailPush(tt, midi + cents / 100, own);
  flash('voice', tt);
}
// минус: «пианино» из треугольников, по-своему расстроено и чуть раньше
function chord(time, notes, dur) {
  if (!audible('keys')) return;
  notes.forEach((m, i) => {
    const tt = Math.max(ctx.currentTime, time - (.012 + i * .012) * t * 2.2);
    const o = ctx.createOscillator(), o2 = ctx.createOscillator(); o.type = 'triangle'; o2.type = 'sine';
    o.frequency.value = mtof(m + 12); o2.frequency.value = mtof(m + 24);
    o.detune.value = rnd(22) * t; o2.detune.value = rnd(30) * t;
    const g = ctx.createGain(), g2 = ctx.createGain(); g2.gain.value = .25;
    const v = .16 * (1 + rnd(.3) * t);
    g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(v, tt + .005); g.gain.exponentialRampToValueAtTime(v * .3, tt + .35); g.gain.exponentialRampToValueAtTime(.0001, tt + dur);
    o.connect(g); o2.connect(g2); g2.connect(g); out(g, 1, .08 + .45 * t);
    o.start(tt); o2.start(tt); o.stop(tt + dur + .05); o2.stop(tt + dur + .05);
  });
  flash('keys', time);
}
// пол: бас, по-своему отстаёт
function bass(time, m, dur) {
  if (!audible('bass')) return;
  const tt = time + .035 * t + rnd(.012) * t;
  const o = ctx.createOscillator(), o2 = ctx.createOscillator(); o.type = 'sine'; o2.type = 'square';
  o.frequency.value = mtof(m); o2.frequency.value = mtof(m); o2.detune.value = 8 * t;
  const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 380 + 300 * t; lp.Q.value = 2;
  const g2 = ctx.createGain(); g2.gain.value = .18; o2.connect(g2); g2.connect(lp); o.connect(lp);
  const g = ctx.createGain(); g.gain.setValueAtTime(0, tt); g.gain.linearRampToValueAtTime(.55, tt + .01); g.gain.exponentialRampToValueAtTime(.2, tt + dur * .7); g.gain.linearRampToValueAtTime(0, tt + dur);
  lp.connect(g); out(g, 1, .25 * t);
  o.start(tt); o2.start(tt); o.stop(tt + dur + .05); o2.stop(tt + dur + .05);
  flash('bass', tt);
}
// бубен: шумовой удар, по-своему свинг и акценты
function tamb(time, accent) {
  if (!audible('tamb')) return;
  const s = noise(), hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 6500;
  const bp = ctx.createBiquadFilter(); bp.type = 'peaking'; bp.frequency.value = 9000; bp.gain.value = 8;
  const g = ctx.createGain(); const v = (accent ? .32 : .18) * (t > .05 ? 1 + rnd(.6) * t : 1) * (accent ? 1 : 1 - .4 * t * Math.random());
  g.gain.setValueAtTime(v, time); g.gain.exponentialRampToValueAtTime(.001, time + .09 + .08 * t);
  s.connect(hp); hp.connect(bp); bp.connect(g); out(g, 1, .2 * t);
  s.start(time); s.stop(time + .25);
  flash('tamb', time);
}

// ---------- секвенсор
function schedule(i, time) {
  const bar = Math.floor(i / STEPS_PER_BAR), s = i % STEPS_PER_BAR, mi = (bar % 8) * 8 + s;
  // бубен на каждую восьмую, свинг по-своему
  const swing = (s % 2 === 1) ? STEP * .33 * t : 0;
  if (bar >= 4 || s % 2 === 0) tamb(time + swing + (t > .05 ? rnd(.01) * t : 0), s % 4 === 2);
  if (s === 0) chord(time, CHORDS[bar % 8], STEP * 8);
  if (s === 4 && bar >= 2) chord(time, CHORDS[bar % 8], STEP * 4);
  if (s === 0 || s === 3 || s === 6) bass(time, BASS[bar % 8] + (s === 6 ? 12 : 0), STEP * (s === 6 ? 2 : 3));
  const m = MEL[mi];
  if (m !== null && bar >= 1) {
    let len = 1; while (s + len < 8 && MEL[mi + len] === null && len < 4) len++;
    sing(time, m, STEP * len * .95, mi);
  }
}
function tick() {
  while (nextTime < ctx.currentTime + .12) {
    if (step >= TOTAL) { stop(); return; }
    schedule(step, nextTime); uiStep(step, nextTime);
    step++; nextTime += STEP;
  }
}
function start() {
  if (!ctx) initAudio();
  ctx.resume();
  if (playing) return;
  playing = true; $('play').classList.add('on');
  if (step >= TOTAL) step = 0;
  nextTime = ctx.currentTime + .1; startAt = nextTime - step * STEP;
  timer = setInterval(tick, 25);
}
function stop() { playing = false; clearInterval(timer); $('play').classList.remove('on'); }
window.__np = { start, stop, setT: (v) => setT(v), glide: (v, ms) => glideT(v, ms), bar: () => Math.floor(step / 8), isDone: () => step >= TOTAL && !playing };

// ---------- живое пение с клавиатуры (1–8 = ступени ми минора)
const SCALE = [64, 66, 67, 69, 71, 72, 74, 76];
function liveNote(deg) {
  if (!ctx) initAudio(); ctx.resume();
  let m = SCALE[deg];
  // машина подтягивает к ближайшей ноте оригинала с силой (1 - t)
  const cur = playing ? MEL[(Math.floor(step / 8) % 8) * 8 + step % 8] : null;
  if (cur !== null && Math.random() < 1 - t) m = cur;
  sing(ctx.currentTime + .01, m, .35, deg);
}
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.key !== ' ') return;
  if (e.key === ' ') { e.preventDefault(); playing ? stop() : start(); return; }
  const n = parseInt(e.key, 10); if (n >= 1 && n <= 8) liveNote(n - 1);
});

// ---------- интерфейс
const staff = $('staff'), g = staff.getContext('2d');
function trailPush(time, pitch, own) { trail.push([time, pitch]); if (trail.length > 400) trail.shift(); }
function flash(id, time) { const el = document.querySelector('.ticket[data-id="' + id + '"]'); if (!el) return; const d = Math.max(0, (time - ctx.currentTime) * 1000); setTimeout(() => { el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 90); }, d); }
function buildUI() {
  // звезда-ценник
  const pts = []; for (let i = 0; i < 56; i++) { const a = Math.PI * i / 28 - Math.PI / 2, r = i % 2 ? 41 : 50; pts.push((50 + r * Math.cos(a)).toFixed(1) + '% ' + (50 + r * Math.sin(a)).toFixed(1) + '%'); }
  $('star').style.clipPath = 'polygon(' + pts.join(',') + ')';
  $('tickets').innerHTML = VOICES.map((v, i) => `<article class="ticket" data-id="${v.id}" style="transform:rotate(${ROTS[i]}deg)">
    <div class="stub"><span class="vname">${v.name}</span><span class="vrole">${v.role}</span>
    <div class="vbtns"><button data-m="${v.id}">M</button><button data-s="${v.id}">S</button><span class="hold"></span></div></div>
    <div class="how"><div class="r">= ${v.r}</div><div class="o">~ ${v.o}</div></div></article>`).join('');
  $('tickets').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.m) { mute[b.dataset.m] = !mute[b.dataset.m]; b.classList.toggle('on', mute[b.dataset.m]); }
    if (b.dataset.s) { solo[b.dataset.s] = !solo[b.dataset.s]; b.classList.toggle('on', solo[b.dataset.s]); } });
  $('scenes').innerHTML = SCENES.map((s) => `<div class="scene" style="flex:${s[4] - s[3] + 1} 1 0"><div class="bar"><div class="fill"></div></div><span class="n">${s[0]} · такты ${s[1]}</span><span class="t">${s[2]}</span></div>`).join('');
  $('gesture').addEventListener('input', (e) => setT(e.target.value / 100));
  $('toRight').addEventListener('click', () => glideT(0));
  $('toOwn').addEventListener('click', () => glideT(1));
  $('play').addEventListener('click', start); $('stop').addEventListener('click', () => { stop(); step = 0; uiStep(0); });
  setT(t); uiStep(0);
}
let glide = null;
function glideT(to, ms = 900) { clearInterval(glide); const from = t, t0 = performance.now(); glide = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); setT(from + (to - from) * (1 - Math.pow(1 - k, 3))); if (k >= 1) clearInterval(glide); }, 16); }
function setT(v) {
  t = Math.max(0, Math.min(1, v));
  $('gesture').value = Math.round(t * 100);
  const mx = Math.round(2 + t * 14), my = Math.round(mx * .6);
  document.documentElement.style.setProperty('--mx', mx + 'px'); document.documentElement.style.setProperty('--my', my + 'px');
  $('gLive').style.opacity = t;
  const own = t >= .5;
  $('sticker').classList.toggle('own', own); $('star').style.background = own ? 'var(--lime)' : 'var(--blue)';
  const rot = (-10 + t * 22).toFixed(1) + 'deg'; $('sticker').style.transform = 'rotate(' + rot + ')'; $('sticker').style.setProperty('--rot', 'rotate(' + rot + ')');
  document.querySelectorAll('.how .r').forEach((e) => { e.classList.toggle('act', !own); e.classList.toggle('dim', own); });
  document.querySelectorAll('.how .o').forEach((e) => { e.classList.toggle('act', own); e.classList.toggle('dim', !own); });
  document.querySelectorAll('.ticket').forEach((el, i) => { el.querySelector('.hold').textContent = Math.round((1 - t) * VOICES[i].k * 100) + '%'; });
  if (ctx) { revSend.gain.setTargetAtTime(.05 + .55 * t, ctx.currentTime, .1); room.gain.setTargetAtTime(.25 * t, ctx.currentTime, .2); }
  led();
}
function led(bar = 1) { const hold = Math.round((1 - t) * 100); const s = `ПЕСНЯ «СОРОК ВОСЕМЬ СТАНЦИЙ»  ···  E MINOR  ···  140 BPM  ···  ТАКТ ${bar}/64  ···  МАШИНА ДЕРЖИТ ${hold}% НОТ  ···  ЖИВОСТЬ ${100 - hold}%  ···  `; $('led').textContent = s + s; }
let lastBar = -1, lastScore = 99;
function uiStep(i, time) {
  const bar = Math.floor(i / 8), d = time ? Math.max(0, (time - ctx.currentTime) * 1000) : 0;
  setTimeout(() => {
    if (bar !== lastBar) {
      lastBar = bar; $('chip').textContent = 'ЭКРАН 01 / ОЦЕНКА ВКЛ / ТАКТ ' + (bar + 1); led(bar + 1);
      const sc = SCENES.findIndex((s) => bar + 1 >= s[3] && bar + 1 <= s[4]);
      document.querySelectorAll('.scene').forEach((el, k) => { el.classList.toggle('cur', k === sc); const s = SCENES[k]; const p = Math.max(0, Math.min(1, (bar + 1 - s[3] + 1) / (s[4] - s[3] + 1))); el.querySelector('.fill').style.width = (bar + 1 < s[3] ? 0 : p * 100) + '%'; });
    }
    const li = Math.floor(bar / 8) % 8, within = (i % 64) / 64, words = LYR[li];
    const cut = Math.round(words.length * Math.min(1, within * 1.15));
    $('sung').textContent = words.slice(0, cut); $('sungL').textContent = words.slice(0, cut); $('rest').textContent = words.slice(cut) || ' ';
    $('next').textContent = '>>  ' + LYR[(li + 1) % 8] + '  /  ' + LYR[(li + 2) % 8] + '  /';
    // баллы: средняя ошибка → 99..40
    const target = Math.round(Math.max(38, Math.min(99, 99 - errAcc * 42)));
    if (errN && target !== lastScore) { lastScore = target; $('score').textContent = target; $('sticker').classList.remove('pop'); void $('sticker').offsetWidth; $('sticker').classList.add('pop');
      $('verdict').textContent = target >= 90 ? 'идеально. как в оригинале' : target >= 72 ? 'неплохо, но мимо' : target >= 55 ? 'машина недовольна' : 'это уже не та песня'; }
  }, d);
}
function draw() {
  const W = staff.width, H = staff.height, now = ctx ? ctx.currentTime : 0;
  g.clearRect(0, 0, W, H);
  const span = STEP * 16, px = W / span, head = W * .56;              // 2 такта на экране
  const y = (m) => H * .85 - (m - 62) / 16 * H * .7;
  g.strokeStyle = 'rgba(14,17,22,.35)'; g.lineWidth = 2; for (let k = 0; k < 5; k++) { const yy = H * (.24 + k * .14); g.beginPath(); g.moveTo(0, yy); g.lineTo(W, yy); g.stroke(); }
  // ноты оригинала
  const pos = ctx && playing ? (now - startAt) / STEP : step;
  for (let k = Math.floor(pos - 20); k < pos + 20; k++) {
    if (k < 8 || k >= TOTAL) continue; const mi = (Math.floor(k / 8) % 8) * 8 + k % 8, m = MEL[mi]; if (m === null) continue;
    let len = 1; while (k % 8 + len < 8 && MEL[mi + len] === null && len < 4) len++;
    const x = head + (k - pos) * STEP * px; g.fillStyle = '#EFEEE8'; g.strokeStyle = '#0E1116'; g.lineWidth = 4;
    g.fillRect(x, y(m) - 18, len * STEP * px - 6, 36); g.strokeRect(x, y(m) - 18, len * STEP * px - 6, 36);
  }
  // голос: зелёная копия со сдвигом + чёрная линия
  const mx = 2 + t * 14;
  [['#A8FF00', mx * 2, mx * 1.2, 10], ['#0E1116', 0, 0, 8]].forEach(([c, dx, dy, lw]) => {
    g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.beginPath(); let on = false;
    for (let k = 0; k < trail.length; k++) { const [tm, p] = trail[k]; if (tm > now) break; const x = head + (tm - now) * px; if (x < -40) continue;
      const end = k + 1 < trail.length && trail[k + 1][0] <= now ? Math.min(trail[k + 1][0], tm + STEP * 3) : Math.min(now, tm + STEP * 3);
      const x2 = head + (end - now) * px, yy = y(p) + dy;
      if (!on) { g.moveTo(x + dx, yy); on = true; } else g.lineTo(x + dx, yy);
      const wob = t * 7; const n = Math.max(2, Math.round((x2 - x) / 12)); for (let s = 1; s <= n; s++) { const xx = x + (x2 - x) * s / n; g.lineTo(xx + dx, yy + Math.sin(xx / 9) * wob); } }
    g.stroke(); });
  g.fillStyle = '#0057FF'; g.fillRect(head - 3, 20, 6, H - 20); g.beginPath(); g.moveTo(head - 22, 0); g.lineTo(head + 22, 0); g.lineTo(head, 28); g.fill();
  requestAnimationFrame(draw);
}
buildUI(); requestAnimationFrame(draw);
})();
