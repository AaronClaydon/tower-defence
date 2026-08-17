"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Point = { x: number; y: number };
type TowerKind = "kinetic" | "flame" | "cryo" | "arc" | "sniper";
type EnemyKind = "runner" | "trooper" | "tank" | "drone";
type Biome = "meadow" | "desert" | "tundra";
type SceneryKind = "tree" | "boulder" | "scrub" | "ice" | "wreck";

type Scenery = Point & { kind: SceneryKind; size: number; rotation: number };

type Tower = {
  id: number;
  kind: TowerKind;
  x: number;
  y: number;
  cooldown: number;
  level: number;
  angle: number;
  targetId?: number;
  flameTo?: Point;
  cryoUntil?: number;
};

type Enemy = {
  id: number;
  kind: EnemyKind;
  hp: number;
  maxHp: number;
  speed: number;
  progress: number;
  slowUntil: number;
  burnUntil: number;
  burnTick: number;
};

type Shot = {
  id: number;
  from: Point;
  to: Point;
  kind: TowerKind;
  life: number;
  maxLife: number;
  field?: boolean;
  radius?: number;
};

type Config = {
  seed: string;
  biome: Biome;
  route: "gentle" | "winding" | "chaotic";
  difficulty: "relaxed" | "standard" | "brutal";
};

const COLS = 18;
const ROWS = 11;
const TAU = Math.PI * 2;

const TOWERS: Record<TowerKind, { name: string; short: string; cost: number; damage: number; range: number; rate: number; color: string; note: string }> = {
  kinetic: { name: "Ballistic", short: "BAL", cost: 65, damage: 18, range: 2.65, rate: 0.55, color: "#f4c95d", note: "Reliable · shreds runners" },
  flame: { name: "Incinerator", short: "FLM", cost: 90, damage: 8, range: 2.15, rate: 0.35, color: "#ff7657", note: "Ignites groups · lingering burn" },
  cryo: { name: "Cryo pulse", short: "CRY", cost: 85, damage: 7, range: 2.2, rate: 0.75, color: "#aab7ff", note: "Radial freeze · slows groups" },
  arc: { name: "Arc coil", short: "ARC", cost: 110, damage: 30, range: 2.35, rate: 1.0, color: "#6de5ff", note: "Radial pulse · anti-armour" },
  sniper: { name: "Longshot", short: "SNP", cost: 150, damage: 95, range: 5.4, rate: 1.8, color: "#d8e2b0", note: "Extreme range · heavy single hit" },
};

const ENEMIES: Record<EnemyKind, { name: string; color: string; baseHp: number; speed: number }> = {
  runner: { name: "Runner", color: "#ffca68", baseHp: 42, speed: 1.42 },
  trooper: { name: "Trooper", color: "#ff8f70", baseHp: 90, speed: 0.9 },
  tank: { name: "Tank", color: "#8fa6b2", baseHp: 250, speed: 0.48 },
  drone: { name: "Drone", color: "#bf9cff", baseHp: 115, speed: 1.08 },
};

const MULTIPLIER: Record<TowerKind, Record<EnemyKind, number>> = {
  kinetic: { runner: 1.45, trooper: 1, tank: 0.45, drone: 0.85 },
  arc: { runner: 0.8, trooper: 0.85, tank: 1.65, drone: 1.3 },
  flame: { runner: 1.1, trooper: 1.5, tank: 0.55, drone: 0.35 },
  cryo: { runner: 0.85, trooper: 0.8, tank: 0.7, drone: 1.25 },
  sniper: { runner: 0.9, trooper: 1.15, tank: 1.3, drone: 0.75 },
};

const TOWER_UNLOCK: Record<TowerKind, number> = { kinetic: 0, flame: 1, cryo: 2, arc: 3, sniper: 4 };
const ENEMY_UNLOCK: Record<EnemyKind, number> = { runner: 0, trooper: 1, drone: 2, tank: 3 };

function hashSeed(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePath(config: Config): Point[] {
  const random = mulberry32(hashSeed(config.seed));
  const turns = config.route === "gentle" ? 3 : config.route === "winding" ? 5 : 7;
  const path: Point[] = [];
  let y = 2 + Math.floor(random() * (ROWS - 4));
  path.push({ x: -0.8, y });
  for (let i = 1; i <= turns; i++) {
    const x = Math.round(i * COLS / (turns + 1)) - .5;
    path.push({ x, y });
    const maxShift = config.route === "gentle" ? 2 : config.route === "winding" ? 3 : 4;
    let next = y;
    for (let attempt = 0; attempt < 8 && Math.abs(next - y) < (config.route === "gentle" ? 1 : 2); attempt++) {
      next = Math.max(1, Math.min(ROWS - 2, y + (random() > .5 ? 1 : -1) * (1 + Math.floor(random() * maxShift))));
    }
    path.push({ x, y: next });
    y = next;
  }
  path.push({ x: COLS - .2, y }, { x: COLS + .45, y });
  return path;
}

function pathLength(path: Point[]) {
  return path.slice(1).reduce((total, point, index) => total + Math.hypot(point.x - path[index].x, point.y - path[index].y), 0);
}

function pointOnPath(path: Point[], progress: number): Point {
  const segments: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const d = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
    segments.push(d);
    total += d;
  }
  let distance = progress * total;
  for (let i = 0; i < segments.length; i++) {
    if (distance <= segments[i]) {
      const t = distance / segments[i];
      return { x: path[i].x + (path[i + 1].x - path[i].x) * t, y: path[i].y + (path[i + 1].y - path[i].y) * t };
    }
    distance -= segments[i];
  }
  return path[path.length - 1];
}

function distanceToPath(path: Point[], x: number, y: number) {
  let min = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    min = Math.min(min, Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
  }
  return min;
}

function makeScenery(config: Config, path: Point[], sector: number): Scenery[] {
  const random = mulberry32(hashSeed(`${config.seed}:scenery`));
  const kinds: Record<Biome, SceneryKind[]> = {
    meadow: ["tree", "tree", "boulder", "scrub"],
    desert: ["boulder", "boulder", "scrub", "wreck"],
    tundra: ["ice", "ice", "boulder", "wreck"],
  };
  const scenery: Scenery[] = [];
  const target = 9 + Math.min(6, sector);
  for (let attempt = 0; attempt < 240 && scenery.length < target; attempt++) {
    const x = Math.floor(random() * COLS), y = Math.floor(random() * ROWS);
    if (x < 1 || x > COLS - 2 || distanceToPath(path, x, y) < 1.35 || scenery.some(item => Math.hypot(item.x - x, item.y - y) < 1.25)) continue;
    const choices = kinds[config.biome];
    scenery.push({ x, y, kind: choices[Math.floor(random() * choices.length)], size: .72 + random() * .38, rotation: random() * TAU });
  }
  return scenery;
}

function mapName(config: Config) {
  const names: Record<Biome, string[]> = {
    meadow: ["Greenfall Pass", "Foxglove Reach", "Mosswater Line"],
    desert: ["Cinder Basin", "Redstone Cut", "Sunscar Route"],
    tundra: ["Whiteglass Line", "Frostbite Pass", "Ironice Reach"],
  };
  const choices = names[config.biome];
  return choices[hashSeed(config.seed) % choices.length];
}

function turnTowards(current: number, target: number, amount: number) {
  const delta = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + Math.max(-amount, Math.min(amount, delta));
}

function waveMix(wave: number, sector: number): EnemyKind[] {
  const count = 5 + Math.floor(wave * 1.65);
  return Array.from({ length: count }, (_, i) => {
    if (sector >= ENEMY_UNLOCK.tank && i % 7 === 4) return "tank";
    if (sector >= ENEMY_UNLOCK.drone && i % 6 === 2) return "drone";
    if (sector >= ENEMY_UNLOCK.trooper && i % 4 === 1) return "trooper";
    return "runner";
  });
}

function wavesForSector(sector: number) {
  return 3 + Math.min(2, Math.floor(sector / 2));
}

function startingSupply(sector: number) {
  return 210 + sector * 20;
}

function randomCourseSeed() {
  return Math.random().toString(36).slice(2, 8).toUpperCase();
}

function configForSector(campaignSeed: string, sector: number): Config {
  const random = mulberry32(hashSeed(`${campaignSeed}:sector:${sector}`));
  const biomes: Biome[] = ["meadow", "desert", "tundra"];
  const routes: Config["route"][] = sector < 2 ? ["gentle", "winding"] : ["gentle", "winding", "chaotic"];
  return {
    seed: `${campaignSeed}-${sector + 1}`,
    biome: biomes[Math.floor(random() * biomes.length)],
    route: routes[Math.floor(random() * routes.length)],
    difficulty: "standard",
  };
}

function sectorUnlock(sector: number) {
  const tower = (Object.keys(TOWER_UNLOCK) as TowerKind[]).find(kind => TOWER_UNLOCK[kind] === sector);
  const enemy = (Object.keys(ENEMY_UNLOCK) as EnemyKind[]).find(kind => ENEMY_UNLOCK[kind] === sector);
  return [tower ? TOWERS[tower].name : null, enemy ? ENEMIES[enemy].name : null].filter(Boolean).join(" + ");
}

const defaultConfig: Config = { seed: "EMBER-17", biome: "meadow", route: "winding", difficulty: "standard" };

export default function Game() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hoverRef = useRef<Point | null>(null);
  const artworkRef = useRef<{ units?: HTMLImageElement; terrain?: HTMLImageElement; sniper?: HTMLImageElement }>({});
  const stateRef = useRef({ towers: [] as Tower[], enemies: [] as Enemy[], shots: [] as Shot[], path: makePath(defaultConfig), scenery: makeScenery(defaultConfig, makePath(defaultConfig), 0), credits: startingSupply(0), lives: 20, wave: 0, sector: 0, targetWaves: wavesForSector(0), campaignSeed: defaultConfig.seed, spawning: [] as EnemyKind[], spawnTimer: 0, running: false, paused: false, speed: 1, time: 0, nextId: 1 });
  const [config, setConfig] = useState(defaultConfig);
  const [started, setStarted] = useState(false);
  const [selected, setSelected] = useState<TowerKind>("kinetic");
  const [wave, setWave] = useState(0);
  const [sector, setSector] = useState(0);
  const [credits, setCredits] = useState(startingSupply(0));
  const [lives, setLives] = useState(20);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [running, setRunning] = useState(false);
  const [hostiles, setHostiles] = useState(0);
  const [toast, setToast] = useState("Select a tower, then tap open ground");
  const [gameOver, setGameOver] = useState(false);
  const [sectorComplete, setSectorComplete] = useState(false);
  const [best, setBest] = useState(0);
  const [savedRun, setSavedRun] = useState<{ campaignSeed: string; sector: number } | null>(null);

  useEffect(() => {
    const hydrationFrame = requestAnimationFrame(() => {
      setBest(Number(localStorage.getItem("holdfast-best") || 0));
      const saved = localStorage.getItem("holdfast-campaign");
      if (saved) {
        try { setSavedRun(JSON.parse(saved)); } catch { localStorage.removeItem("holdfast-campaign"); }
      }
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    const units = new Image();
    const terrain = new Image();
    const sniper = new Image();
    units.src = "/game-units-cartoon.png";
    terrain.src = "/game-terrain-cartoon.png";
    sniper.src = "/game-sniper-cartoon.png";
    units.onload = () => { artworkRef.current.units = units; };
    terrain.onload = () => { artworkRef.current.terrain = terrain; };
    sniper.onload = () => { artworkRef.current.sniper = sniper; };
    return () => cancelAnimationFrame(hydrationFrame);
  }, []);

  const sync = useCallback(() => {
    const s = stateRef.current;
    setWave(s.wave); setSector(s.sector); setCredits(Math.floor(s.credits)); setLives(s.lives); setPaused(s.paused); setSpeed(s.speed); setRunning(s.running); setHostiles(s.enemies.length + s.spawning.length);
  }, []);

  const buildSector = useCallback((campaignSeed: string, nextSector: number) => {
    const sectorConfig = configForSector(campaignSeed, nextSector);
    const path = makePath(sectorConfig);
    stateRef.current = { towers: [], enemies: [], shots: [], path, scenery: makeScenery(sectorConfig, path, nextSector), credits: startingSupply(nextSector), lives: 20, wave: 0, sector: nextSector, targetWaves: wavesForSector(nextSector), campaignSeed, spawning: [], spawnTimer: 0, running: false, paused: false, speed: 1, time: 0, nextId: 1 };
    setConfig(sectorConfig);
    const save = { campaignSeed, sector: nextSector };
    localStorage.setItem("holdfast-campaign", JSON.stringify(save));
    setSavedRun(save);
    setSelected("kinetic"); setGameOver(false); setSectorComplete(false); setStarted(true); setToast(`Sector ${nextSector + 1} · survive ${wavesForSector(nextSector)} waves`); sync();
  }, [sync]);

  const startCampaign = useCallback((campaignSeed = randomCourseSeed()) => buildSector(campaignSeed, 0), [buildSector]);

  const advanceSector = useCallback(() => {
    const s = stateRef.current;
    buildSector(s.campaignSeed, s.sector + 1);
  }, [buildSector]);

  const retrySector = useCallback(() => {
    const s = stateRef.current;
    buildSector(s.campaignSeed, s.sector);
  }, [buildSector]);

  const startWave = useCallback(() => {
    const s = stateRef.current;
    if (s.running || s.paused || gameOver || sectorComplete) return;
    s.wave += 1;
    s.spawning = waveMix(s.wave + Math.floor(s.sector * .5), s.sector);
    s.spawnTimer = 0;
    s.running = true;
    setToast(s.wave % 5 === 0 ? "Armoured assault incoming" : `Wave ${s.wave} deployed`);
    sync();
  }, [gameOver, sectorComplete, sync]);

  const togglePause = () => { stateRef.current.paused = !stateRef.current.paused; sync(); };
  const cycleSpeed = () => { stateRef.current.speed = stateRef.current.speed === 1 ? 2 : stateRef.current.speed === 2 ? 3 : 1; sync(); };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();

    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
        canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = rect.width, h = rect.height, cell = Math.min(w / COLS, h / ROWS);
      const ox = (w - COLS * cell) / 2, oy = (h - ROWS * cell) / 2;
      const palette = config.biome === "desert" ? ["#efa84b", "#c9773d", "#ffd074"] : config.biome === "tundra" ? ["#c7efff", "#72b9dc", "#e7faff"] : ["#75c94f", "#b98552", "#f1d19a"];
      ctx.clearRect(0, 0, w, h); ctx.fillStyle = palette[0]; ctx.fillRect(0, 0, w, h);
      const terrain = artworkRef.current.terrain;
      if (terrain) {
        const biomeIndex = { meadow: 0, desert: 1, tundra: 2 }[config.biome];
        const sourceWidth = terrain.naturalWidth / 3;
        const sourceHeight = Math.min(terrain.naturalHeight, sourceWidth * h / w);
        const availableY = Math.max(0, terrain.naturalHeight - sourceHeight);
        const sourceY = hashSeed(config.seed) % Math.max(1, Math.floor(availableY));
        ctx.drawImage(terrain, biomeIndex * sourceWidth, sourceY, sourceWidth, sourceHeight, 0, 0, w, h);
        const shade = ctx.createLinearGradient(0, 0, 0, h);
        shade.addColorStop(0, "rgba(255,255,255,.04)"); shade.addColorStop(1, "rgba(38,51,76,.12)");
        ctx.fillStyle = shade; ctx.fillRect(0, 0, w, h);
      } else {
        for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
          ctx.fillStyle = (x + y) % 2 ? palette[0] : palette[1];
          ctx.fillRect(ox + x * cell + 0.5, oy + y * cell + 0.5, cell - 1, cell - 1);
        }
      }
      const path = stateRef.current.path;
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.beginPath(); path.forEach((p, i) => { const px = ox + (p.x + 0.5) * cell, py = oy + (p.y + 0.5) * cell; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
      ctx.strokeStyle = "rgba(35,48,72,.86)"; ctx.lineWidth = cell * 1.04; ctx.stroke();
      ctx.strokeStyle = palette[1]; ctx.lineWidth = cell * .82; ctx.stroke();
      ctx.strokeStyle = palette[2]; ctx.lineWidth = cell * .58; ctx.stroke();
      ctx.setLineDash([cell * .15, cell * .3]); ctx.strokeStyle = "rgba(255,250,220,.64)"; ctx.lineWidth = Math.max(2,cell*.045); ctx.stroke(); ctx.setLineDash([]);

      const toPx = (p: Point) => ({ x: ox + (p.x + .5) * cell, y: oy + (p.y + .5) * cell });
      ctx.strokeStyle = "rgba(222,240,225,.12)"; ctx.lineWidth = 1; ctx.strokeRect(ox + .5, oy + .5, COLS * cell - 1, ROWS * cell - 1);
      for (let i = 1; i < path.length - 1; i++) {
        const prev = path[i - 1], point = path[i], next = path[i + 1];
        if ((prev.x === point.x) !== (point.x === next.x)) {
          const p = toPx(point); ctx.beginPath(); ctx.arc(p.x, p.y, cell * .12, 0, TAU); ctx.fillStyle = "rgba(246,220,132,.58)"; ctx.fill();
          ctx.beginPath(); ctx.arc(p.x, p.y, cell * .055, 0, TAU); ctx.fillStyle = "rgba(34,39,35,.82)"; ctx.fill();
        }
      }

      const scenery = stateRef.current.scenery;
      for (const item of scenery) {
        const p = toPx(item); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(item.rotation); ctx.scale(item.size, item.size);
        ctx.beginPath(); ctx.ellipse(cell * .08, cell * .25, cell * .34, cell * .16, 0, 0, TAU); ctx.fillStyle = "rgba(3,7,8,.4)"; ctx.fill();
        if (item.kind === "tree") {
          ctx.fillStyle = "#443c2d"; ctx.fillRect(-cell*.07,-cell*.08,cell*.14,cell*.38);
          for(const [x,y,r,c] of [[-.16,-.08,.24,"#183c2c"],[.14,-.1,.22,"#24533b"],[0,-.28,.27,"#2f6746"]] as const){ctx.beginPath();ctx.arc(cell*x,cell*y,cell*r,0,TAU);ctx.fillStyle=c;ctx.fill();}
        } else if (item.kind === "boulder") {
          ctx.beginPath();for(let i=0;i<7;i++){const angle=i/7*TAU,r=cell*(.25+(i%2)*.065);const x=Math.cos(angle)*r,y=Math.sin(angle)*r*.78;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}ctx.closePath();ctx.fillStyle=config.biome==="desert"?"#795c42":"#58666a";ctx.fill();ctx.strokeStyle="rgba(230,238,225,.22)";ctx.lineWidth=1.5;ctx.stroke();
        } else if (item.kind === "scrub") {
          ctx.strokeStyle=config.biome==="desert"?"#8e774c":"#476745";ctx.lineWidth=Math.max(1.5,cell*.045);for(let i=0;i<7;i++){ctx.beginPath();ctx.moveTo(0,cell*.18);ctx.lineTo(Math.sin(i*2.2)*cell*.27,-cell*(.05+(i%3)*.13));ctx.stroke();}
        } else if (item.kind === "ice") {
          ctx.beginPath();ctx.moveTo(0,-cell*.42);ctx.lineTo(cell*.18,-cell*.05);ctx.lineTo(cell*.12,cell*.28);ctx.lineTo(-cell*.16,cell*.3);ctx.lineTo(-cell*.22,-cell*.06);ctx.closePath();ctx.fillStyle="rgba(159,218,232,.72)";ctx.fill();ctx.strokeStyle="rgba(226,250,255,.7)";ctx.stroke();
        } else {
          ctx.fillStyle="#343c3a";ctx.fillRect(-cell*.34,-cell*.19,cell*.68,cell*.38);ctx.fillStyle="#ab6841";ctx.fillRect(-cell*.25,-cell*.12,cell*.22,cell*.24);ctx.strokeStyle="#1b2221";ctx.lineWidth=2;ctx.strokeRect(-cell*.34,-cell*.19,cell*.68,cell*.38);
        }
        ctx.restore();
      }

      const isBlocked = (x: number, y: number) => scenery.some(item => Math.hypot(item.x - x, item.y - y) < .58);
      if (started && !stateRef.current.running) {
        for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
          if (distanceToPath(path, x, y) < .9 || isBlocked(x, y) || stateRef.current.towers.some(t => t.x === x && t.y === y)) continue;
          const p = toPx({x,y});ctx.beginPath();ctx.arc(p.x,p.y,cell*.08,0,TAU);ctx.fillStyle="rgba(215,240,198,.2)";ctx.fill();ctx.strokeStyle="rgba(215,240,198,.16)";ctx.stroke();
        }
      }
      const hover = hoverRef.current;
      if (started && hover && hover.x >= 0 && hover.x < COLS && hover.y >= 0 && hover.y < ROWS) {
        const existing = stateRef.current.towers.find(t => t.x === hover.x && t.y === hover.y); const kind = existing?.kind || selected; const p = toPx(hover);
        const valid = !!existing || (distanceToPath(path, hover.x, hover.y) >= .78 && !isBlocked(hover.x, hover.y));
        ctx.beginPath();ctx.arc(p.x,p.y,TOWERS[kind].range*cell,0,TAU);ctx.fillStyle=valid?"rgba(214,242,92,.055)":"rgba(255,118,87,.045)";ctx.fill();ctx.strokeStyle=valid?"rgba(214,242,92,.32)":"rgba(255,118,87,.35)";ctx.setLineDash([5,5]);ctx.stroke();ctx.setLineDash([]);
        ctx.beginPath();ctx.arc(p.x,p.y,cell*.4,0,TAU);ctx.fillStyle=valid?"rgba(214,242,92,.13)":"rgba(255,118,87,.15)";ctx.fill();ctx.strokeStyle=valid?"rgba(214,242,92,.72)":"rgba(255,118,87,.72)";ctx.stroke();
      }

      const spawn = toPx({x:0,y:path[0].y}), core = toPx({x:COLS-1,y:path[path.length-1].y});
      for (const [p, color, label] of [[spawn,"#ff7657","IN"],[core,"#d6f25c","CORE"]] as const) {
        ctx.beginPath();ctx.arc(p.x,p.y,cell*.43,0,TAU);ctx.fillStyle="rgba(9,15,17,.88)";ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=2;ctx.stroke();ctx.beginPath();ctx.arc(p.x,p.y,cell*.29,0,TAU);ctx.strokeStyle=`${color}88`;ctx.stroke();ctx.fillStyle=color;ctx.font=`800 ${Math.max(7,cell*.14)}px monospace`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(label,p.x,p.y+1);
      }

      const units = artworkRef.current.units;
      const sniperArt = artworkRef.current.sniper;
      const towerCrop: Partial<Record<TowerKind, [number, number, number, number]>> = {
        kinetic: [70, 55, 290, 390], flame: [420, 55, 285, 390], cryo: [780, 55, 290, 400], arc: [1155, 65, 300, 385],
      };
      const enemyCrop: Record<EnemyKind, [number, number, number, number]> = {
        runner: [105, 570, 225, 310], trooper: [420, 550, 275, 340], drone: [715, 555, 345, 335], tank: [1135, 450, 320, 535],
      };
      for (const tower of stateRef.current.towers) {
        if(tower.kind!=="cryo"||!tower.cryoUntil||tower.cryoUntil<=stateRef.current.time)continue;
        const p=toPx(tower),radius=TOWERS.cryo.range*cell*.62,remaining=tower.cryoUntil-stateRef.current.time,alpha=Math.min(1,remaining/.35);
        ctx.save();const frost=ctx.createRadialGradient(p.x,p.y,cell*.12,p.x,p.y,radius);frost.addColorStop(0,`rgba(228,252,255,${.48*alpha})`);frost.addColorStop(.62,`rgba(168,226,255,${.34*alpha})`);frost.addColorStop(1,"rgba(151,217,255,0)");ctx.beginPath();for(let i=0;i<24;i++){const angle=i/24*TAU,r=radius*(.84+.1*Math.sin(tower.id*2.7+i*4.3));const x=p.x+Math.cos(angle)*r,y=p.y+Math.sin(angle)*r;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}ctx.closePath();ctx.fillStyle=frost;ctx.fill();ctx.strokeStyle=`rgba(224,250,255,${.5*alpha})`;ctx.lineWidth=2;ctx.stroke();for(let i=0;i<18;i++){const angle=i/18*TAU+tower.id*.61,r=radius*(.18+(i%6)*.12),x=p.x+Math.cos(angle)*r,y=p.y+Math.sin(angle)*r;ctx.beginPath();ctx.moveTo(x-cell*.07,y);ctx.lineTo(x+cell*.07,y);ctx.moveTo(x,y-cell*.07);ctx.lineTo(x,y+cell*.07);ctx.strokeStyle=`rgba(244,254,255,${(.32+(i%3)*.12)*alpha})`;ctx.lineWidth=1.3;ctx.stroke();}ctx.restore();
      }
      for (const tower of stateRef.current.towers) {
        const p = toPx(tower); const data = TOWERS[tower.kind];
        ctx.beginPath(); ctx.ellipse(p.x, p.y + cell * .28, cell * .43, cell * .18, 0, 0, TAU); ctx.fillStyle = "rgba(3,7,8,.45)"; ctx.fill();
        ctx.save(); ctx.translate(p.x, p.y); if (tower.kind !== "arc" && tower.kind !== "cryo") ctx.rotate(tower.angle);
        const crop = towerCrop[tower.kind];
        if (tower.kind === "sniper" && sniperArt) {
          ctx.drawImage(sniperArt, -cell * .55, -cell * 1.05, cell * 1.1, cell * 1.42);
        } else if (units && crop) {
          const [sx, sy, sw, sh] = crop;
          ctx.drawImage(units, sx, sy, sw, sh, -cell * .56, -cell * .62, cell * 1.12, cell * 1.2);
        } else {
          ctx.beginPath(); ctx.arc(0, 0, cell * .34, 0, TAU); ctx.fillStyle = "#10191d"; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = data.color; ctx.stroke();
          ctx.fillStyle = data.color; ctx.fillRect(-cell * .06, -cell * .5, cell * .12, cell * .55);
        }
        ctx.restore();
        if (tower.level > 1) {
          ctx.beginPath(); ctx.arc(p.x + cell * .31, p.y - cell * .3, cell * .13, 0, TAU); ctx.fillStyle = data.color; ctx.fill();
          ctx.fillStyle = "#081012"; ctx.font = `800 ${Math.max(8, cell * .16)}px monospace`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(String(tower.level), p.x + cell * .31, p.y - cell * .29);
        }
      }
      for (const enemy of stateRef.current.enemies) {
        const pos = toPx(pointOnPath(path, enemy.progress)); const data = ENEMIES[enemy.kind];
        const size = enemy.kind === "runner" ? [.5, .7] : enemy.kind === "trooper" ? [.68, .82] : enemy.kind === "drone" ? [.95, .82] : [.72, 1.08];
        ctx.beginPath(); ctx.ellipse(pos.x, pos.y + cell * size[1] * .28, cell * size[0] * .42, cell * size[1] * .17, 0, 0, TAU); ctx.fillStyle = "rgba(2,6,8,.48)"; ctx.fill();
        if (units) {
          const [sx, sy, sw, sh] = enemyCrop[enemy.kind];
          ctx.drawImage(units, sx, sy, sw, sh, pos.x - cell * size[0] / 2, pos.y - cell * size[1] / 2, cell * size[0], cell * size[1]);
        } else {
          ctx.beginPath(); ctx.arc(pos.x, pos.y, cell * (enemy.kind === "runner" ? .2 : .27), 0, TAU); ctx.fillStyle = data.color; ctx.fill();
        }
        if (enemy.burnUntil > stateRef.current.time) {
          for (let i = 0; i < 5; i++) {
            const phase = stateRef.current.time * (4.2 + i * .18) + enemy.id * .71 + i * 1.37;
            const flameX = pos.x + Math.sin(phase) * cell * (.12 + i * .018);
            const flameY = pos.y + cell * .18 - ((phase % 1.7) / 1.7) * cell * .65;
            ctx.beginPath(); ctx.arc(flameX, flameY, cell * (.045 + (i % 2) * .018), 0, TAU);
            ctx.fillStyle = i % 2 ? "rgba(255,214,79,.82)" : "rgba(255,85,36,.78)"; ctx.fill();
          }
        }
        const barY = pos.y - cell * (size[1] / 2 + .1);
        ctx.fillStyle = "rgba(5,8,10,.72)"; ctx.fillRect(pos.x-cell*.3,barY,cell*.6,4);
        ctx.fillStyle = enemy.burnUntil > stateRef.current.time ? "#ff7657" : "#71e2a6"; ctx.fillRect(pos.x-cell*.3,barY,cell*.6*Math.max(0,enemy.hp/enemy.maxHp),4);
      }
      for (const tower of stateRef.current.towers) {
        if(tower.kind!=="flame"||!tower.flameTo)continue;
        const a=toPx(tower),b=toPx(tower.flameTo),dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy),nx=length?-dy/length:0,ny=length?dx/length:0;
        ctx.save();ctx.globalCompositeOperation="lighter";ctx.lineCap="round";ctx.shadowColor="#ff6a20";ctx.shadowBlur=cell*.34;
        const outer=ctx.createLinearGradient(a.x,a.y,b.x,b.y);outer.addColorStop(0,"rgba(255,239,145,.86)");outer.addColorStop(.45,"rgba(255,121,29,.76)");outer.addColorStop(1,"rgba(255,54,14,.08)");ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle=outer;ctx.lineWidth=cell*.34;ctx.stroke();
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle="rgba(255,236,112,.72)";ctx.lineWidth=cell*.13;ctx.stroke();
        for(let i=0;i<26;i++){const t=(i/26+stateRef.current.time*1.9)%1,jitter=Math.sin(tower.id*1.7+i*3.9+stateRef.current.time*12)*cell*.2*t,radius=cell*(.075+.17*t),fade=.5+.5*Math.sin(Math.PI*t);ctx.beginPath();ctx.arc(a.x+dx*t+nx*jitter,a.y+dy*t+ny*jitter,radius,0,TAU);ctx.fillStyle=i%4?`rgba(255,83,20,${.5*fade})`:`rgba(255,229,91,${.76*fade})`;ctx.fill();}
        ctx.restore();
      }
      for (const shot of stateRef.current.shots) {
        const a=toPx(shot.from), b=toPx(shot.to); const alpha = Math.max(0, shot.life / shot.maxLife);
        if (shot.kind === "arc") {
          if(shot.field){const pulse=1-alpha,radius=(shot.radius??1)*cell,outer=radius*(.72+.28*pulse);ctx.save();ctx.globalCompositeOperation="lighter";const field=ctx.createRadialGradient(b.x,b.y,0,b.x,b.y,outer);field.addColorStop(0,`rgba(215,250,255,${alpha*.24})`);field.addColorStop(.62,`rgba(92,214,255,${alpha*.12})`);field.addColorStop(1,"rgba(65,180,255,0)");ctx.beginPath();ctx.arc(b.x,b.y,outer,0,TAU);ctx.fillStyle=field;ctx.fill();ctx.shadowColor="#6de5ff";ctx.shadowBlur=12;for(let ring=0;ring<3;ring++){ctx.beginPath();ctx.arc(b.x,b.y,radius*(.22+ring*.28+pulse*.14),0,TAU);ctx.strokeStyle=`rgba(${ring===1?220:109},${ring===1?250:229},255,${alpha*(.72-ring*.14)})`;ctx.lineWidth=ring===2?2.5:1.5;ctx.stroke();}for(let i=0;i<12;i++){const angle=i/12*TAU+shot.id*.37,inner=radius*(.3+(i%3)*.13),spark=radius*(.08+.03*(i%2)),flicker=.45+.25*Math.sin(stateRef.current.time*18+i*2.1);ctx.beginPath();ctx.arc(b.x+Math.cos(angle)*inner,b.y+Math.sin(angle)*inner,spark,angle-.18,angle+.18);ctx.strokeStyle=`rgba(205,248,255,${alpha*flicker})`;ctx.lineWidth=1.4;ctx.stroke();}ctx.restore();}
        } else if (shot.kind === "cryo" && shot.field) {
          const pulse=1-alpha,radius=(shot.radius??1)*cell,outer=radius*(.28+.72*pulse);ctx.save();ctx.globalCompositeOperation="lighter";ctx.beginPath();ctx.arc(b.x,b.y,outer,0,TAU);ctx.strokeStyle=`rgba(225,250,255,${alpha*.86})`;ctx.lineWidth=cell*.08;ctx.shadowColor="#bcecff";ctx.shadowBlur=14;ctx.stroke();for(let i=0;i<16;i++){const angle=i/16*TAU+shot.id*.29,r=radius*(.22+(i%4)*.18)*pulse,x=b.x+Math.cos(angle)*r,y=b.y+Math.sin(angle)*r,size=cell*(.055+.025*(i%3));ctx.beginPath();ctx.moveTo(x-size,y);ctx.lineTo(x+size,y);ctx.moveTo(x,y-size);ctx.lineTo(x,y+size);ctx.strokeStyle=`rgba(239,253,255,${alpha*(.55+(i%2)*.25)})`;ctx.lineWidth=1.5;ctx.stroke();}ctx.restore();
        } else {
          ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.strokeStyle=shot.kind==="sniper"?`rgba(245,255,220,${alpha})`:TOWERS[shot.kind].color;ctx.globalAlpha=alpha;ctx.lineWidth=shot.kind==="sniper"?1.4:2;ctx.shadowColor=TOWERS[shot.kind].color;ctx.shadowBlur=shot.kind==="sniper"?10:3;ctx.stroke();ctx.shadowBlur=0;ctx.globalAlpha=1;
        }
      }
      const vignette=ctx.createRadialGradient(w*.5,h*.48,Math.min(w,h)*.18,w*.5,h*.48,Math.max(w,h)*.72);vignette.addColorStop(0,"rgba(38,51,79,0)");vignette.addColorStop(1,"rgba(38,51,79,.18)");ctx.fillStyle=vignette;ctx.fillRect(0,0,w,h);
      if (!started) { ctx.fillStyle="rgba(38,51,79,.28)";ctx.fillRect(0,0,w,h); }
    };

    const tick = (now: number) => {
      const realDt = Math.min(.04, (now-last)/1000); last=now;
      const s=stateRef.current; const dt=realDt*s.speed;
      if (started && !s.paused && !gameOver && !sectorComplete) {
        s.time += dt;
        if (s.spawning.length) { s.spawnTimer-=dt; if(s.spawnTimer<=0){ const kind=s.spawning.shift()!; const diff=config.difficulty==="relaxed"?.82:config.difficulty==="brutal"?1.25:1; const hpScale=(1+Math.pow(s.wave+s.sector*.5,1.12)*.16)*(1+s.sector*.06)*(1+Math.max(0,s.sector-3)*.03); const hp=ENEMIES[kind].baseHp*hpScale*diff; s.enemies.push({id:s.nextId++,kind,hp,maxHp:hp,speed:ENEMIES[kind].speed*(1+Math.min(.22,s.sector*.015)),progress:0,slowUntil:0,burnUntil:0,burnTick:0});s.spawnTimer=Math.max(.2,.82-(s.wave+s.sector)*.018); } }
        for(const enemy of s.enemies){
          const routeLength=pathLength(s.path),travelScale=20+Math.max(0,routeLength-19.25)*.35;const slow=enemy.slowUntil>s.time?.5:1; enemy.progress += dt*enemy.speed*slow/travelScale;
          if(enemy.burnUntil>s.time && enemy.burnTick<=s.time){enemy.hp-=4;enemy.burnTick=s.time+.32;}
        }
        for(const tower of s.towers){
          tower.cooldown-=dt;
          const tpos={x:tower.x,y:tower.y};const data=TOWERS[tower.kind];const levelScale=1+(tower.level-1)*.35;
          if(tower.kind==="arc"||tower.kind==="cryo"){
            tower.angle=0;tower.targetId=undefined;tower.flameTo=undefined;if(tower.cooldown>0)continue;
            const caught=s.enemies.filter(enemy=>{const p=pointOnPath(s.path,enemy.progress);return Math.hypot(p.x-tpos.x,p.y-tpos.y)<=data.range;});
            if(!caught.length)continue;
            if(tower.kind==="arc"){for(const enemy of caught)enemy.hp-=data.damage*.72*levelScale*MULTIPLIER.arc[enemy.kind];}
            else{for(const enemy of caught){enemy.hp-=data.damage*levelScale*MULTIPLIER.cryo[enemy.kind];enemy.slowUntil=Math.max(enemy.slowUntil,s.time+1.8);}tower.cryoUntil=s.time+1.35;}
            const pulseLife=tower.kind==="arc"?.52:.62;s.shots.push({id:s.nextId++,from:tpos,to:tpos,kind:tower.kind,life:pulseLife,maxLife:pulseLife,field:true,radius:data.range});tower.cooldown=data.rate;continue;
          }
          let target:Enemy|undefined; let bestProgress=-1;
          for(const enemy of s.enemies){const ep=pointOnPath(s.path,enemy.progress);if(Math.hypot(ep.x-tpos.x,ep.y-tpos.y)<=TOWERS[tower.kind].range && enemy.progress>bestProgress){target=enemy;bestProgress=enemy.progress;}}
          if(!target){tower.targetId=undefined;tower.flameTo=undefined;continue;}
          tower.targetId=target.id;const ep=pointOnPath(s.path,target.progress);const desiredAngle=Math.atan2(ep.y-tower.y,ep.x-tower.x)+Math.PI/2;const turnSpeed=tower.kind==="sniper"?2.4:5.8;tower.angle=turnTowards(tower.angle,desiredAngle,turnSpeed*dt);
          const aimError=Math.abs(Math.atan2(Math.sin(desiredAngle-tower.angle),Math.cos(desiredAngle-tower.angle)));tower.flameTo=tower.kind==="flame"&&aimError<.32?ep:undefined;if(tower.cooldown>0||aimError>.26)continue;
          target.hp-=data.damage*levelScale*MULTIPLIER[tower.kind][target.kind];
          if(tower.kind==="flame"){
            for(const enemy of s.enemies){const p=pointOnPath(s.path,enemy.progress);if(Math.hypot(p.x-ep.x,p.y-ep.y)<=.62){if(enemy!==target)enemy.hp-=3*levelScale;enemy.burnUntil=Math.max(enemy.burnUntil,s.time+1.45);if(enemy.burnTick<=s.time)enemy.burnTick=s.time+.2;}}
          }
          if(tower.kind!=="flame"){const shotLife=tower.kind==="sniper"?.22:.16;s.shots.push({id:s.nextId++,from:tpos,to:ep,kind:tower.kind,life:shotLife,maxLife:shotLife});}
          tower.cooldown=data.rate;
        }
        s.shots.forEach(x=>x.life-=dt);s.shots=s.shots.filter(x=>x.life>0);
        const escaped=s.enemies.filter(x=>x.progress>=1); if(escaped.length){s.lives-=escaped.reduce((n,e)=>n+(e.kind==="tank"?3:1),0);s.enemies=s.enemies.filter(x=>x.progress<1);sync();}
        const dead=s.enemies.filter(x=>x.hp<=0); if(dead.length){s.credits+=dead.reduce((n,e)=>n+(e.kind==="tank"?20:e.kind==="drone"?13:e.kind==="trooper"?11:9),0);s.enemies=s.enemies.filter(x=>x.hp>0);sync();}
        if(s.lives<=0){s.lives=0;s.running=false;setGameOver(true);const newBest=Math.max(best,s.sector+1);setBest(newBest);localStorage.setItem("holdfast-best",String(newBest));sync();}
        else if(s.running&&!s.spawning.length&&!s.enemies.length){s.running=false;if(s.wave>=s.targetWaves){setSectorComplete(true);const newBest=Math.max(best,s.sector+1);setBest(newBest);localStorage.setItem("holdfast-best",String(newBest));const nextSave={campaignSeed:s.campaignSeed,sector:s.sector+1};localStorage.setItem("holdfast-campaign",JSON.stringify(nextSave));setSavedRun(nextSave);setToast("Sector objective complete");}else{s.credits+=30+Math.floor(s.wave*4);setToast(`Wave cleared · +${30+Math.floor(s.wave*4)} supply`);}sync();}
      }
      draw(); raf=requestAnimationFrame(tick);
    };
    raf=requestAnimationFrame(tick); return()=>cancelAnimationFrame(raf);
  },[best,config.biome,config.difficulty,config.seed,gameOver,sectorComplete,selected,started,sync]);

  const pointerCell = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas=canvasRef.current!;const r=canvas.getBoundingClientRect();const cell=Math.min(r.width/COLS,r.height/ROWS);const ox=(r.width-COLS*cell)/2,oy=(r.height-ROWS*cell)/2;
    return {x:Math.floor((event.clientX-r.left-ox)/cell),y:Math.floor((event.clientY-r.top-oy)/cell)};
  };
  const trackPointer = (event: React.PointerEvent<HTMLCanvasElement>) => { hoverRef.current=pointerCell(event); };
  const placeTower = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if(!started||gameOver||sectorComplete)return; const {x,y}=pointerCell(event);if(x<0||x>=COLS||y<0||y>=ROWS)return;
    const s=stateRef.current;if(distanceToPath(s.path,x,y)<.78){setToast("Keep the supply road clear");return;}const existing=s.towers.find(t=>t.x===x&&t.y===y);if(existing){const cost=Math.floor(TOWERS[existing.kind].cost*.65*existing.level);if(existing.level>=3){setToast("Tower already at maximum level");return;}if(s.credits<cost){setToast(`Need ${cost-s.credits} more supply to upgrade`);return;}s.credits-=cost;existing.level++;setToast(`${TOWERS[existing.kind].name} upgraded to Mk ${existing.level}`);sync();return;}
    if(s.scenery.some(item=>Math.hypot(item.x-x,item.y-y)<.58)){setToast("Terrain blocks construction here");return;}
    const data=TOWERS[selected];if(s.credits<data.cost){setToast(`Need ${data.cost-s.credits} more supply`);return;}s.credits-=data.cost;s.towers.push({id:s.nextId++,kind:selected,x,y,cooldown:0,level:1,angle:0});setToast(`${data.name} deployed`);sync();
  };

  return <main className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">H</span><div><strong>HOLDFAST</strong><small>PROCEDURAL DEFENCE</small></div></div>
      <div className="status-strip"><div><span>SECTOR</span><b>{started?sector+1:"—"}</b></div><div><span>WAVES</span><b>{started?`${wave}/${wavesForSector(sector)}`:"—"}</b></div><div><span>SUPPLY</span><b>{credits}</b></div><div><span>CORE</span><b className={lives<6?"danger":""}>{lives}</b></div><div className="best"><span>RUN BEST</span><b>{best}</b></div></div>
      <div className="controls"><button onClick={togglePause} disabled={!started||gameOver} aria-label={paused?"Resume":"Pause"}>{paused?"▶":"Ⅱ"}</button><button onClick={cycleSpeed} disabled={!started||gameOver} aria-label="Game speed">{speed}×</button></div>
    </header>

    <section className="play-area">
      <aside className="arsenal">
        <div className="panel-label">ARSENAL</div>
        {(Object.keys(TOWERS) as TowerKind[]).map(kind=>{const locked=started&&sector<TOWER_UNLOCK[kind];return <button key={kind} disabled={locked} className={`tower-card ${selected===kind?"selected":""} ${locked?"locked":""}`} onClick={()=>!locked&&setSelected(kind)} style={{"--tower":TOWERS[kind].color} as React.CSSProperties}>
          <span className={`tower-icon tower-${kind}`}>{locked&&<small>LOCK</small>}</span><span className="tower-copy"><strong>{TOWERS[kind].name}</strong><small>{locked?`Unlocks in sector ${TOWER_UNLOCK[kind]+1}`:TOWERS[kind].note}</small></span><span className="tower-mobile"><strong>{TOWERS[kind].short}</strong><small>{locked?`S${TOWER_UNLOCK[kind]+1}`:`¤${TOWERS[kind].cost}`}</small></span><b>{locked?`S${TOWER_UNLOCK[kind]+1}`:TOWERS[kind].cost}</b>
        </button>})}
        <div className="intel"><div className="panel-label">KNOWN THREATS</div><p><i className="runner-dot"/> Runners fear ballistic fire</p>{sector>=ENEMY_UNLOCK.trooper&&<p><i className="trooper-dot"/> Troopers burn quickly</p>}{sector>=ENEMY_UNLOCK.drone&&<p><i className="drone-dot"/> Drones resist flame</p>}{sector>=ENEMY_UNLOCK.tank&&<p><i className="tank-dot"/> Tanks conduct arc damage</p>}</div>
      </aside>

      <div className="battlefield-wrap">
        <canvas ref={canvasRef} onPointerMove={trackPointer} onPointerLeave={()=>{hoverRef.current=null;}} onPointerDown={placeTower} aria-label="Procedural battlefield. Tap open ground to place the selected tower."/>
        <div className="map-tag"><span>{started?mapName(config):"UNMAPPED TERRITORY"}</span><b>{config.biome} · {config.route}</b><strong>{started?`THREAT ${String(sector+1).padStart(2,"0")}`:config.seed}</strong></div>
        <div className="toast" key={toast}>{toast}</div>
        {!started&&<div className="briefing">
          <span className="eyebrow">{savedRun?"OPERATION IN PROGRESS":"NEW OPERATION"}</span><h1>{savedRun?<>The road<br/><em>remembers.</em></>:<>Every road is<br/><em>new territory.</em></>}</h1><p>{savedRun?`Your ${savedRun.campaignSeed} campaign is saved at Sector ${savedRun.sector+1}.` : "Each campaign generates its own biomes, routes, threats, and unlock path. Survive as long as you can."}</p>
          <div className="gameover-actions">{savedRun&&<button className="primary" onClick={()=>buildSector(savedRun.campaignSeed,savedRun.sector)}>CONTINUE SECTOR {savedRun.sector+1}</button>}<button className={savedRun?"secondary":"primary"} onClick={()=>startCampaign()}>NEW CAMPAIGN</button></div>
        </div>}
        {sectorComplete&&<div className="briefing gameover"><span className="eyebrow">SECTOR {sector+1} SECURED</span><h1>Road clear.<br/><em>Move forward.</em></h1><p>Sector {sector+2} has a new layout, tougher enemies, and a {wavesForSector(sector+1)}-wave objective.{sectorUnlock(sector+1)&&<> New intel: <strong>{sectorUnlock(sector+1)}</strong>.</>}</p><div className="gameover-actions"><button className="primary" onClick={advanceSector}>ENTER SECTOR {sector+2}</button></div></div>}
        {gameOver&&<div className="briefing gameover"><span className="eyebrow">SECTOR {sector+1} LOST</span><h1>Hold the line.<br/><em>Try it again.</em></h1><p>Your campaign and generated map sequence are saved. Retry this sector, or deliberately return to the beginning.</p><div className="gameover-actions"><button className="primary" onClick={retrySector}>RETRY SECTOR {sector+1}</button><button className="secondary" onClick={()=>startCampaign(stateRef.current.campaignSeed)}>RESTART CAMPAIGN</button></div></div>}
      </div>
    </section>

    <footer className="command-bar"><div className="mission"><span className={`pulse ${running?"live":""}`}/><div><small>{running?"IN CONTACT":sectorComplete?"OBJECTIVE COMPLETE":wave?"WAVE CLEARED":"AWAITING DEPLOYMENT"}</small><strong>{running?`${hostiles} hostiles tracked`:sectorComplete?"Advance to the next sector":wave?`${wavesForSector(sector)-wave} waves remain`:"Build towers before launching"}</strong></div></div><button className="wave-button" onClick={startWave} disabled={!started||running||gameOver||sectorComplete}>{running?"WAVE ACTIVE":sectorComplete?"SECTOR CLEAR":`DEPLOY WAVE ${wave+1}`} <span>→</span></button></footer>
  </main>;
}
