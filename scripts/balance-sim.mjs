#!/usr/bin/env node

// A deliberately conservative headless model of Holdfast's economy. It models
// unlocks, wave composition, armour matchups, firing cadence, route quality,
// kill income, and between-wave supply. It is not a replacement for playtests;
// it is a regression guard against impossible openings and flat difficulty.

const TOWERS = {
  kinetic: { cost: 65, damage: 18, range: 2.65, rate: .55, unlock: 0 },
  flame: { cost: 90, damage: 8, range: 1.85, rate: .35, unlock: 1 },
  cryo: { cost: 85, damage: 7, range: 2.2, rate: .75, unlock: 2 },
  arc: { cost: 110, damage: 30, range: 2.35, rate: 1, unlock: 3 },
  sniper: { cost: 150, damage: 95, range: 5.4, rate: 1.8, unlock: 4 },
};
const ENEMIES = {
  runner: { hp: 42, speed: 1.42, reward: 9, lives: 1, unlock: 0 },
  trooper: { hp: 90, speed: .9, reward: 11, lives: 1, unlock: 1 },
  drone: { hp: 115, speed: 1.08, reward: 13, lives: 1, unlock: 2 },
  tank: { hp: 250, speed: .48, reward: 20, lives: 3, unlock: 3 },
};
const MULT = {
  kinetic: { runner: 1.45, trooper: 1, tank: .45, drone: .85 },
  flame: { runner: 1.1, trooper: 1.5, tank: .55, drone: .35 },
  cryo: { runner: .85, trooper: .8, tank: .7, drone: 1.25 },
  arc: { runner: .8, trooper: .85, tank: 1.65, drone: 1.3 },
  sniper: { runner: .9, trooper: 1.15, tank: 1.3, drone: .75 },
};

function hashSeed(value) {
  let hash = 2166136261;
  for (const char of value) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}
function random(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function wavesForSector(sector) { return 3 + Math.min(2, Math.floor(sector / 2)); }
function waveMix(wave, sector) {
  const count = 5 + Math.floor(wave * 1.65);
  return Array.from({ length: count }, (_, i) => {
    if (sector >= 3 && i % 7 === 4) return "tank";
    if (sector >= 2 && i % 6 === 2) return "drone";
    if (sector >= 1 && i % 4 === 1) return "trooper";
    return "runner";
  });
}

function chooseTower(strategy, unlocked, composition, owned, rng) {
  if (strategy === "novice") {
    if (rng() < .72) return unlocked[Math.floor(rng() * unlocked.length)];
    return unlocked.reduce((a, b) => TOWERS[a].cost < TOWERS[b].cost ? a : b);
  }
  const total = composition.length;
  return unlocked.slice().sort((a, b) => {
    const score = kind => {
      const baseDps = TOWERS[kind].damage / TOWERS[kind].rate;
      const weighted = composition.reduce((sum, enemy) => sum + MULT[kind][enemy], 0) / total;
      const utility = strategy === "aware" ? (kind === "cryo" ? 1.28 : kind === "flame" ? 1.18 : 1) : 1;
      const diversity = strategy === "aware" && !owned[kind] ? 1.12 : 1;
      return baseDps * weighted * utility * diversity / TOWERS[kind].cost;
    };
    return score(b) - score(a);
  })[0];
}

function simulateSector({ sector, seed, strategy, startingSupply, sectorSupply, costScale, rewardScale, waveOffset, hpSectorScale, lateHpScale }) {
  const rng = random(hashSeed(`${seed}:${sector}:${strategy}`));
  const routeQuality = .84 + rng() * .22;
  const skill = strategy === "aware" ? .96 : strategy === "balanced" ? .88 : .77;
  const towers = [];
  const owned = {};
  let supply = startingSupply + sector * sectorSupply;
  let lives = 20;

  for (let localWave = 1; localWave <= wavesForSector(sector); localWave++) {
    const threatWave = localWave + Math.floor(sector * waveOffset);
    const composition = waveMix(threatWave, sector);
    const unlocked = Object.keys(TOWERS).filter(kind => TOWERS[kind].unlock <= sector);
    while (true) {
      const affordable = unlocked.filter(kind => Math.round(TOWERS[kind].cost * costScale) <= supply);
      if (!affordable.length) break;
      const kind = chooseTower(strategy, affordable, composition, owned, rng);
      supply -= Math.round(TOWERS[kind].cost * costScale);
      towers.push(kind); owned[kind] = (owned[kind] || 0) + 1;
    }

    const hpScale = (1 + Math.pow(localWave + sector * .5, 1.12) * .16) * (1 + sector * hpSectorScale) * (1 + Math.max(0, sector - 3) * lateHpScale);
    const totalHp = composition.reduce((sum, kind) => sum + ENEMIES[kind].hp * hpScale, 0);
    const spawnSpan = (composition.length - 1) * Math.max(.2, .82 - (localWave + sector) * .018);
    const averageSpeed = composition.reduce((sum, kind) => sum + ENEMIES[kind].speed * (1 + Math.min(.22, sector * .015)), 0) / composition.length;
    let damageCapacity = 0;
    for (const kind of towers) {
      const tower = TOWERS[kind];
      const weightedMultiplier = composition.reduce((sum, enemy) => sum + MULT[kind][enemy], 0) / composition.length;
      const engagement = spawnSpan + (tower.range * 2.1 / averageSpeed);
      const statusUtility = kind === "cryo" ? 1.22 : kind === "flame" ? 1.3 : kind === "arc" ? 1.12 : 1;
      damageCapacity += tower.damage / tower.rate * weightedMultiplier * engagement * statusUtility * routeQuality * skill;
    }
    const killFraction = Math.min(1, damageCapacity / totalHp);
    const escaped = composition.slice(Math.floor(composition.length * killFraction));
    lives -= escaped.reduce((sum, kind) => sum + ENEMIES[kind].lives, 0);
    const killed = composition.slice(0, composition.length - escaped.length);
    supply += killed.reduce((sum, kind) => sum + ENEMIES[kind].reward * rewardScale, 0);
    if (lives <= 0) return { win: false, lives: 0, supply, towers: towers.length };
    if (localWave < wavesForSector(sector)) supply += 30 + Math.floor(localWave * 4);
  }
  return { win: true, lives, supply, towers: towers.length };
}

function evaluate(candidate, seeds = 140) {
  const strategies = ["novice", "balanced", "aware"];
  const rates = Object.fromEntries(strategies.map(s => [s, Array(8).fill(0)]));
  const lives = Object.fromEntries(strategies.map(s => [s, Array(8).fill(0)]));
  for (let n = 0; n < seeds; n++) {
    for (let sector = 0; sector < 8; sector++) for (const strategy of strategies) {
      const result = simulateSector({ sector, seed: `SIM-${n}`, strategy, ...candidate });
      rates[strategy][sector] += result.win ? 1 : 0;
      lives[strategy][sector] += result.lives;
    }
  }
  for (const strategy of strategies) for (let sector = 0; sector < 8; sector++) {
    rates[strategy][sector] = Math.round(rates[strategy][sector] / seeds * 100);
    lives[strategy][sector] = +(lives[strategy][sector] / seeds).toFixed(1);
  }
  const target = [100, 98, 95, 90, 78, 65, 48, 32];
  const error = rates.aware.reduce((sum, rate, i) => sum + Math.abs(rate - target[i]), 0)
    + Math.max(0, 75 - rates.novice[0]) * 2
    + Math.max(0, rates.aware[7] - 55);
  return { candidate, rates, lives, error };
}

const search = process.argv.includes("--search");
const candidates = [];
if (search) {
  for (const startingSupply of [210, 220, 230])
    for (const sectorSupply of [12, 16, 20])
      for (const costScale of [.95, 1])
        for (const waveOffset of [.5, .65])
          for (const hpSectorScale of [.04, .06])
            for (const lateHpScale of [.03, .05, .07])
              candidates.push({ startingSupply, sectorSupply, costScale, rewardScale: 1, waveOffset, hpSectorScale, lateHpScale });
} else candidates.push({ startingSupply: 210, sectorSupply: 20, costScale: 1, rewardScale: 1, waveOffset: .5, hpSectorScale: .06, lateHpScale: .03 });
const results = candidates.map(candidate => evaluate(candidate, search ? 90 : 180)).sort((a, b) => a.error - b.error);
for (const result of results.slice(0, search ? 8 : 1)) {
  console.log(`\nstart=${result.candidate.startingSupply}+${result.candidate.sectorSupply}/sector cost×${result.candidate.costScale} rewards×${result.candidate.rewardScale} wave+${result.candidate.waveOffset}/sector hp+${result.candidate.hpSectorScale}/sector late+${result.candidate.lateHpScale} score=${result.error}`);
  console.log("strategy  S1  S2  S3  S4  S5  S6  S7  S8");
  for (const strategy of ["novice", "balanced", "aware"]) console.log(`${strategy.padEnd(9)} ${result.rates[strategy].map(v => String(v).padStart(3)).join(" ")}`);
  console.log(`aware hp  ${result.lives.aware.map(v => String(v).padStart(3)).join(" ")}`);
}

if (process.argv.includes("--verify")) {
  const { rates } = results[0];
  const checks = [
    [rates.novice[0] >= 90, "Sector 1 must remain learnable for novice placement"],
    [rates.aware[5] >= 60, "Counter-aware play should reliably reach Sector 7"],
    [rates.aware[7] >= 10 && rates.aware[7] <= 60, "Sector 8 should be difficult but not impossible"],
    [rates.aware[7] < rates.aware[5], "Late campaign must be harder than the middle campaign"],
  ];
  const failures = checks.filter(([passed]) => !passed);
  if (failures.length) {
    for (const [, message] of failures) console.error(`FAIL: ${message}`);
    process.exit(1);
  }
  console.log("\nBalance regression checks passed.");
}
