/**
 * ╔══════════════════════════════════════════════════════════════════╗
 * ║       SPORT VERSUS — CRICKET DATA TOOLKIT v3.0                 ║
 * ║  Multi-mode CLI tool for cricket matchup data engineering       ║
 * ║  Crash-safe with Resume capability & Rate Limit protection     ║
 * ║  ★ OPTIMIZED: Player Cache + Concurrency 5 + Stream I/O       ║
 * ╚══════════════════════════════════════════════════════════════════╝
 *
 * Modes:
 *   crawl_teams           — Fetch all teams from SportMonks API
 *   make_player_matchup   — Generate player vs player combinations
 *   make_team_matchup     — Generate team vs team combinations
 *   crawl_player_matchup  — Crawl player stats from a matchup CSV
 *   crawl_team_matchup    — Crawl team stats + scorecards from a matchup CSV
 *
 * See README.md for full documentation.
 */

require("dotenv").config();
const fs = require("fs");
const path = require("path");
const csvParser = require("csv-parser");
const axios = require("axios");

// ─── CONFIG ────────────────────────────────────────────────────────
const API_TOKEN = process.env.SPORTMONKS_CRICKET_TOKEN;
const BASE_URL = "https://cricket.sportmonks.com/api/v2.0";
const CONCURRENCY = 5;          // Max parallel keyword processing
const MAX_RETRIES = 3;          // Retry count on 429 / network error
const RETRY_DELAY_MS = 3000;    // Wait between retries
const INTER_REQUEST_MS = 150;   // Breathing room between API calls (reduced from 300)

const OUTPUT_PLAYERS = path.join(__dirname, "output_players.csv");
const OUTPUT_TEAMS = path.join(__dirname, "output_teams.csv");
const OUTPUT_SCORECARDS = path.join(__dirname, "output_scorecards.csv");

// ─── OUTPUT CSV HEADERS ────────────────────────────────────────────
const CSV_HEADER_PLAYERS = [
  "Keyword",
  "PlayerA_Name", "PlayerA_ID", "PlayerA_Matches", "PlayerA_Runs",
  "PlayerA_HighestScore", "PlayerA_100s", "PlayerA_50s",
  "PlayerA_Average", "PlayerA_StrikeRate",
  "PlayerB_Name", "PlayerB_ID", "PlayerB_Matches", "PlayerB_Runs",
  "PlayerB_HighestScore", "PlayerB_100s", "PlayerB_50s",
  "PlayerB_Average", "PlayerB_StrikeRate",
  "Status"
].join(",");

const CSV_HEADER_TEAMS = [
  "Keyword", "Matchup_ID",
  "TeamA_Name", "TeamA_ID", "TeamA_Trophies",
  "TeamB_Name", "TeamB_ID", "TeamB_Trophies",
  "Status"
].join(",");

const CSV_HEADER_SCORECARDS = [
  "Matchup_ID", "Fixture_ID", "Date", "Venue", "Inning", "Team", "Role", 
  "Player_Name", "Batting_Status", "R_O", "B_M", "4s_R", "6s_W", "SR_Econ"
].join(",");

// ─── UTILITIES ─────────────────────────────────────────────────────
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Escape a value for CSV output.
 * Wraps in quotes if it contains commas, quotes, or newlines.
 */
function csvEscape(val) {
  if (val === null || val === undefined) return "N/A";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const getWorldCups = (teamName) => {
  const name = teamName.toLowerCase();
  if (name.includes("australia")) return 6;
  if (name.includes("india") || name.includes("west indies")) return 2;
  if (name.includes("england") || name.includes("sri lanka") || name.includes("pakistan")) return 1;
  return 0; 
};

const getLeagueTitles = (teamName) => {
  const name = teamName.toLowerCase();
  if (name.includes("chennai") || name.includes("mumbai")) return 5;
  if (name.includes("kolkata")) return 3;
  if (name.includes("sunrisers") || name.includes("rajasthan") || name.includes("gujarat") || name.includes("deccan")) return 1;
  return 0;
};

// ─── IN-MEMORY PLAYER CACHE ───────────────────────────────────────
// Key: normalized player name (lowercase trimmed)
// Value: { id, fullname, stats } or null (not found)
// This eliminates redundant API calls when the same player appears in many keywords.
const playerCache = new Map();
let cacheHits = 0;
let cacheMisses = 0;

// Mutex map to prevent duplicate in-flight requests for the same player/team
const playerInFlight = new Map();

/**
 * Get entity data with caching.
 * 'type' must be either "player" or "team".
 */
async function getEntityWithCache(entityName, type) {
  const key = `${type}_${entityName.trim().toLowerCase()}`;
  if (!key) return null;

  // Check cache first
  if (playerCache.has(key)) {
    cacheHits++;
    return playerCache.get(key);
  }

  // Check if another task is already fetching this entity
  if (playerInFlight.has(key)) {
    cacheHits++;
    return playerInFlight.get(key);
  }

  // Create a promise for this entity and store it
  cacheMisses++;
  const fetchPromise = (async () => {
    try {
      let searchResult = null;
      let stats = null;
      
      if (type === "player") {
        searchResult = await searchPlayer(entityName);
        if (searchResult) {
          stats = await getPlayerCareerStats(searchResult.id);
        }
      } else if (type === "team") {
        searchResult = await searchTeam(entityName);
        if (searchResult) {
          // Fetch full team with results
          const teamData = await apiGet(`/teams/${searchResult.id}`, { include: "results" });
          const isNational = teamData?.data?.national_team;
          
          stats = {
            matches: "N/A", runs: "N/A", highest_score: "N/A",
            hundreds: "N/A", fifties: "N/A", average: "N/A", strike_rate: "N/A",
            results: teamData?.data?.results || [],
            trophies: isNational ? getWorldCups(searchResult.fullname) : getLeagueTitles(searchResult.fullname)
          };
        }
      }

      if (!searchResult) {
        playerCache.set(key, null);
        return null;
      }

      const entityData = {
        id: searchResult.id,
        fullname: searchResult.fullname,
        stats: stats,
        isTeam: type === "team"
      };
      
      playerCache.set(key, entityData);
      return entityData;
    } catch (err) {
      console.error(`  ✗ Cache fetch failed for "${entityName}": ${err.message}`);
      playerCache.set(key, null);
      return null;
    } finally {
      playerInFlight.delete(key);
    }
  })();

  playerInFlight.set(key, fetchPromise);
  return fetchPromise;
}

// ─── API LAYER (with Retry + Rate-Limit protection) ────────────────
let lastRequestTime = 0;

/**
 * Makes a GET request to SportMonks Cricket API with automatic retry
 * on 429 (Too Many Requests) and transient network errors.
 */
async function apiGet(endpoint, params = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const allParams = { ...params, api_token: API_TOKEN };

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      // Throttle: ensure minimum gap between requests
      const now = Date.now();
      const timeSinceLast = now - lastRequestTime;
      if (timeSinceLast < INTER_REQUEST_MS) {
        await delay(INTER_REQUEST_MS - timeSinceLast);
      }
      lastRequestTime = Date.now();

      const response = await axios.get(url, {
        params: allParams,
        timeout: 15000, // 15s timeout
      });

      return response.data;
    } catch (err) {
      const status = err.response?.status;
      const isRetryable = status === 429 || status === 503 || !status;

      if (isRetryable && attempt < MAX_RETRIES) {
        const waitMs = status === 429 ? RETRY_DELAY_MS * attempt : RETRY_DELAY_MS;
        console.warn(
          `  ⚠ API ${status || "NETWORK_ERROR"} on ${endpoint} — retry ${attempt}/${MAX_RETRIES} in ${waitMs}ms`
        );
        await delay(waitMs);
        continue;
      }

      throw new Error(
        `API error: ${status || "NETWORK"} ${err.message} [${endpoint}]`
      );
    }
  }
}

// ─── SPORTMONKS DATA FUNCTIONS ─────────────────────────────────────

/**
 * Search for a player by name. Returns { id, fullname } or null.
 * Strategy:
 *   1. Search by lastname filter
 *   2. Try exact fullname match
 *   3. Try partial/contains match
 *   4. Try firstname-initial match (e.g. "Aamer Malik" matches "A Malik")
 *   5. Fallback: search by firstname as lastname (some names are reversed in DB)
 */
async function searchPlayer(playerName) {
  const trimmed = playerName.trim();
  if (!trimmed) return null;

  const parts = trimmed.split(/\s+/);
  const lastName = parts[parts.length - 1];
  const firstName = parts.slice(0, -1).join(" ");

  // Helper: try to find best match from a result array
  function findBestMatch(data, searchName) {
    if (!data || data.length === 0) return null;
    const lower = searchName.toLowerCase();
    const nameParts = lower.split(/\s+/);
    const firstInitial = nameParts[0]?.[0]; // e.g. 'a' from 'aamer'
    const lastPart = nameParts[nameParts.length - 1];

    // Priority 1: Exact fullname match
    const exact = data.find(p => p.fullname.toLowerCase() === lower);
    if (exact) return { id: exact.id, fullname: exact.fullname };

    // Priority 2: Contains match (either direction)
    const contains = data.find(p =>
      p.fullname.toLowerCase().includes(lower) ||
      lower.includes(p.fullname.toLowerCase())
    );
    if (contains) return { id: contains.id, fullname: contains.fullname };

    // Priority 3: Firstname initial + lastname match
    // e.g. "Aamer Malik" should match "A Malik" (firstname initial = 'A')
    if (firstInitial && lastPart) {
      const initialMatch = data.find(p => {
        const pLower = p.fullname.toLowerCase();
        const pParts = pLower.split(/\s+/);
        if (pParts.length < 2) return false;
        const pFirst = pParts[0];
        const pLast = pParts[pParts.length - 1];
        return pLast === lastPart && pFirst[0] === firstInitial;
      });
      if (initialMatch) return { id: initialMatch.id, fullname: initialMatch.fullname };
    }

    // Priority 4: Lastname only match (pick the one with most similar firstname)
    if (nameParts.length >= 2) {
      const lastOnly = data.find(p => {
        const pLower = p.fullname.toLowerCase();
        return pLower.split(/\s+/).pop() === lastPart;
      });
      // Only use if there's exactly 1 result with that lastname, to avoid false positives
      const lastOnlyAll = data.filter(p => p.fullname.toLowerCase().split(/\s+/).pop() === lastPart);
      if (lastOnlyAll.length === 1) return { id: lastOnlyAll[0].id, fullname: lastOnlyAll[0].fullname };
    }

    return null;
  }

  try {
    // Step 1: Search by lastname
    const result = await apiGet("/players", { "filter[lastname]": lastName });
    const match = findBestMatch(result?.data, trimmed);
    if (match) return match;

    // Step 2: Fallback — if name has multiple parts, try searching the first part as lastname
    // Handles cases where DB stores name differently (e.g. "Malik Aamer" vs "Aamer Malik")
    if (parts.length >= 2 && parts[0] !== lastName) {
      const fallbackResult = await apiGet("/players", { "filter[lastname]": parts[0] });
      const fallbackMatch = findBestMatch(fallbackResult?.data, trimmed);
      if (fallbackMatch) return fallbackMatch;
    }

    return null;
  } catch (err) {
    console.error(`  ✗ Search failed for "${trimmed}": ${err.message}`);
    return null;
  }
}

/**
 * Search for a team by name. Returns { id, fullname } or null.
 */
async function searchTeam(teamName) {
  const trimmed = teamName.trim();
  if (!trimmed) return null;

  try {
    const result = await apiGet("/teams", {
      "filter[name]": trimmed,
    });

    if (!result?.data || result.data.length === 0) return null;

    // Try exact name match first
    const exactMatch = result.data.find(
      (t) => t.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (exactMatch) return { id: exactMatch.id, fullname: exactMatch.name };

    // Fallback: partial match
    const partialMatch = result.data.find((t) =>
      t.name.toLowerCase().includes(trimmed.toLowerCase()) ||
      trimmed.toLowerCase().includes(t.name.toLowerCase())
    );
    if (partialMatch) return { id: partialMatch.id, fullname: partialMatch.name };

    // If no reasonable match, return null
    return null;
  } catch (err) {
    console.error(`  ✗ Team search failed for "${trimmed}": ${err.message}`);
    return null;
  }
}

/**
 * Fetch career stats for a player by ID.
 * Aggregates batting stats across all career entries (Test, ODI, T20I seasons).
 *
 * SportMonks career structure:
 *   career[] → each entry has { type: "T20I"|"ODI"|"Test", batting: { matches, runs_scored, ... } }
 */
async function getPlayerCareerStats(playerId) {
  try {
    const result = await apiGet(`/players/${playerId}`, {
      include: "career",
    });

    if (!result?.data?.career || result.data.career.length === 0) {
      return null;
    }

    const career = result.data.career;

    let totalMatches = 0;
    let totalRuns = 0;
    let highestScore = 0;
    let totalHundreds = 0;
    let totalFifties = 0;
    let avgSum = 0;
    let srSum = 0;
    let avgCount = 0;

    for (const entry of career) {
      const bat = entry.batting;
      if (!bat) continue;

      totalMatches += bat.matches || 0;
      totalRuns += bat.runs_scored || 0;

      const hs = bat.highest_inning_score || 0;
      if (hs > highestScore) highestScore = hs;

      totalHundreds += bat.hundreds || 0;
      totalFifties += bat.fifties || 0;

      if (bat.average && bat.average > 0) {
        avgSum += bat.average;
        avgCount++;
      }
      if (bat.strike_rate && bat.strike_rate > 0) {
        srSum += bat.strike_rate;
      }
    }

    return {
      matches: totalMatches,
      runs: totalRuns,
      highest_score: highestScore,
      hundreds: totalHundreds,
      fifties: totalFifties,
      average: avgCount > 0 ? parseFloat((avgSum / avgCount).toFixed(2)) : 0,
      strike_rate: avgCount > 0 ? parseFloat((srSum / avgCount).toFixed(2)) : 0,
    };
  } catch (err) {
    console.error(`  ✗ Career stats failed for ID ${playerId}: ${err.message}`);
    return null;
  }
}

// ─── SINGLE KEYWORD PROCESSOR ──────────────────────────────────────

/**
 * Process one keyword object end-to-end.
 * item = { keyword: "A vs B", type: "player"|"team" }
 * Returns a CSV row string (without newline).
 */
async function processKeyword(item) {
  const { keyword, type } = item;
  const parts = keyword.split(" vs ");
  if (parts.length !== 2) {
    return null;
  }

  const entityAName = parts[0].trim();
  const entityBName = parts[1].trim();

  if (!entityAName || !entityBName) {
    return null;
  }

  // Fetch both entities using strictly the specified type
  const [entityA, entityB] = await Promise.all([
    getEntityWithCache(entityAName, type),
    getEntityWithCache(entityBName, type),
  ]);

  // If EITHER entity not found → skip
  if (!entityA || !entityB) {
    return null; // Signal to main loop: skip this row entirely
  }

  // Calculate Outputs based on type
  let scorecardRows = [];
  let csvRowStr = "";

  if (type === "team") {
    const t1Id = entityA.id.toString();
    const t2Id = entityB.id.toString();
    const matchupId = `${t1Id}_${t2Id}`;

    if (entityA.stats?.results && entityA.stats.results.length > 0) {
      // Find ALL H2H matches
      const h2hMatches = entityA.stats.results
        .filter(f => 
          (f.localteam_id?.toString() === t1Id && f.visitorteam_id?.toString() === t2Id) ||
          (f.localteam_id?.toString() === t2Id && f.visitorteam_id?.toString() === t1Id)
        )
        .sort((a, b) => new Date(b.starting_at).getTime() - new Date(a.starting_at).getTime());

      for (const match of h2hMatches) {
        try {
          const fixtureRes = await apiGet(`/fixtures/${match.id}`, { include: "runs,batting.batsman,batting.result,bowling.bowler,venue" });
          const f = fixtureRes?.data;
          if (!f) continue;
          
          const date = new Date(f.starting_at).toLocaleDateString("en-GB");
          const venue = f.venue?.name || "Unknown";
          
          const getTeamName = (id) => {
              if(id?.toString() === t1Id) return entityA.fullname;
              if(id?.toString() === t2Id) return entityB.fullname;
              return "Unknown";
          };

          const runsArr = f.runs || [];

          // Process Batters
          const battingArr = f.batting || [];
          for (const b of battingArr) {
              const teamName = getTeamName(b.team_id);
              const inningInfo = runsArr.find(r => r.team_id === b.team_id);
              const inningNum = inningInfo ? inningInfo.inning : (b.team_id?.toString() === t1Id ? 1 : 2);
              
              const r = [
                 csvEscape(matchupId), csvEscape(f.id), csvEscape(date), csvEscape(venue), csvEscape(inningNum),
                 csvEscape(teamName), "Batter", csvEscape(b.batsman?.fullname || "Unknown"), 
                 csvEscape(b.result?.name || "Not Out"), csvEscape(b.score), csvEscape(b.ball),
                 csvEscape(b.four_x), csvEscape(b.six_x), csvEscape(b.rate)
              ];
              scorecardRows.push(r.join(","));
          }

          // Process Bowlers
          const bowlingArr = f.bowling || [];
          for (const bw of bowlingArr) {
              const teamName = getTeamName(bw.team_id);
              // Inning is against the opposing team
              const battingTeamId = bw.team_id?.toString() === t1Id ? parseInt(t2Id) : parseInt(t1Id);
              const inningInfo = runsArr.find(r => r.team_id === battingTeamId);
              const inningNum = inningInfo ? inningInfo.inning : (battingTeamId === parseInt(t1Id) ? 1 : 2);
              
              const r = [
                 csvEscape(matchupId), csvEscape(f.id), csvEscape(date), csvEscape(venue), csvEscape(inningNum),
                 csvEscape(teamName), "Bowler", csvEscape(bw.bowler?.fullname || "Unknown"), 
                 "N/A", csvEscape(bw.overs), csvEscape(bw.medians || 0),
                 csvEscape(bw.runs), csvEscape(bw.wickets), csvEscape(bw.rate)
              ];
              scorecardRows.push(r.join(","));
          }
        } catch (err) {
          console.warn(`  ⚠ Failed to fetch H2H fixture ${match.id}: ${err.message}`);
        }
      }
    }

    csvRowStr = [
      csvEscape(keyword), csvEscape(matchupId),
      csvEscape(entityA.fullname), csvEscape(entityA.id), csvEscape(entityA.stats?.trophies ?? "N/A"),
      csvEscape(entityB.fullname), csvEscape(entityB.id), csvEscape(entityB.stats?.trophies ?? "N/A"),
      "Success"
    ].join(",");
  } else {
    // Type is player
    const statsA = entityA?.stats || {};
    const statsB = entityB?.stats || {};

    // If either player has NO career data at all → skip entirely
    const hasStatsA = statsA.matches != null || statsA.runs != null;
    const hasStatsB = statsB.matches != null || statsB.runs != null;
    if (!hasStatsA || !hasStatsB) {
      return null;
    }

    csvRowStr = [
      csvEscape(keyword),
      csvEscape(entityA?.fullname || entityAName), csvEscape(entityA?.id || "N/A"),
      csvEscape(statsA.matches ?? "N/A"), csvEscape(statsA.runs ?? "N/A"), csvEscape(statsA.highest_score ?? "N/A"), csvEscape(statsA.hundreds ?? "N/A"), csvEscape(statsA.fifties ?? "N/A"), csvEscape(statsA.average ?? "N/A"), csvEscape(statsA.strike_rate ?? "N/A"),
      csvEscape(entityB?.fullname || entityBName), csvEscape(entityB?.id || "N/A"),
      csvEscape(statsB.matches ?? "N/A"), csvEscape(statsB.runs ?? "N/A"), csvEscape(statsB.highest_score ?? "N/A"), csvEscape(statsB.hundreds ?? "N/A"), csvEscape(statsB.fifties ?? "N/A"), csvEscape(statsB.average ?? "N/A"), csvEscape(statsB.strike_rate ?? "N/A"),
      "Success"
    ].join(",");
  }

  return { type, csvRow: csvRowStr, scorecardRows };
}


// ─── GENERATOR MODES ───────────────────────────────────────────────

async function crawlTeamsMode() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║           MODE: CRAWL ALL TEAMS                      ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  if (!API_TOKEN) {
    console.error("✗ FATAL: SPORTMONKS_CRICKET_TOKEN not found in .env");
    process.exit(1);
  }

  let page = 1;
  let allTeams = [];
  let hasMore = true;

  while(hasMore) {
    console.log(`Fetching page ${page}...`);
    try {
      const res = await apiGet("/teams", { page: page, include: "country" });
      const data = res?.data || [];
      allTeams = allTeams.concat(data);
      
      const meta = res?.meta || {};
      if (meta.pagination && meta.pagination.current_page < meta.pagination.total_pages) {
        page++;
      } else {
        hasMore = false;
      }
    } catch(e) {
      console.error(`  ✗ Error fetching page ${page}:`, e.message);
      break;
    }
  }

  const outPath = path.join(__dirname, "all_teams.csv");
  const ws = fs.createWriteStream(outPath, { encoding: 'utf-8' });
  ws.write("id,name,national_team,country_id\n");
  for (const t of allTeams) {
    ws.write(`${t.id},${csvEscape(t.name)},${t.national_team ? 'true' : 'false'},${t.country_id || ''}\n`);
  }
  ws.end();
  console.log(`✔ Successfully saved ${allTeams.length} teams to all_teams.csv`);
}

async function makePlayerMatchupMode(minMatches) {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log(`║      MODE: MAKE PLAYER MATCHUPS (Min: ${minMatches})           ║`);
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const cricketersFile = path.join(__dirname, "cricketers.csv");
  if (!fs.existsSync(cricketersFile)) {
    console.error(`✗ FATAL: ${cricketersFile} not found.`);
    process.exit(1);
  }

  console.log(`Reading cricketers.csv and filtering (min-matches = ${minMatches})...`);
  const players = [];
  await new Promise((resolve, reject) => {
    fs.createReadStream(cricketersFile, { encoding: "utf-8" })
      .pipe(csvParser())
      .on("data", (row) => {
        const test = parseFloat(row.Test) || 0;
        const odi = parseFloat(row.ODI) || 0;
        const t20 = parseFloat(row.T20) || 0;
        const total = test + odi + t20;
        if (total >= minMatches && row.Name) {
          players.push(row.Name.trim());
        }
      })
      .on("end", resolve)
      .on("error", reject);
  });

  console.log(`✔ Filtered down to ${players.length} famous players.`);
  
  const outPath = path.join(__dirname, "player_matchups.csv");
  const ws = fs.createWriteStream(outPath, { encoding: 'utf-8' });
  ws.write("Player Keyword\n");
  
  let count = 0;
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      ws.write(`${csvEscape(players[i] + ' vs ' + players[j])}\n`);
      count++;
    }
  }
  ws.end();
  console.log(`✔ Successfully generated ${count} unique matchups to player_matchups.csv`);
}

async function makeTeamMatchupMode() {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║           MODE: MAKE TEAM MATCHUPS                   ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  const teamsFile = path.join(__dirname, "all_teams.csv");
  if (!fs.existsSync(teamsFile)) {
    console.error("✗ FATAL: all_teams.csv not found. Please run --mode crawl_teams first.");
    process.exit(1);
  }

  console.log("Reading all_teams.csv...");
  const national = [];
  const franchise = [];
  await new Promise((resolve, reject) => {
    fs.createReadStream(teamsFile, { encoding: "utf-8" })
      .pipe(csvParser())
      .on("data", (row) => {
        if (!row.name) return;
        if (row.national_team === 'true') {
          national.push(row.name.trim());
        } else {
          franchise.push(row.name.trim());
        }
      })
      .on("end", resolve)
      .on("error", reject);
  });

  console.log(`✔ Found ${national.length} National teams and ${franchise.length} Franchise teams.`);
  const outPath = path.join(__dirname, "team_matchups.csv");
  const ws = fs.createWriteStream(outPath, { encoding: 'utf-8' });
  ws.write("Team Keyword\n");
  
  let count = 0;
  for (let i = 0; i < national.length; i++) {
    for (let j = i + 1; j < national.length; j++) {
      ws.write(`${csvEscape(national[i] + ' vs ' + national[j])}\n`);
      count++;
    }
  }
  for (let i = 0; i < franchise.length; i++) {
    for (let j = i + 1; j < franchise.length; j++) {
      ws.write(`${csvEscape(franchise[i] + ' vs ' + franchise[j])}\n`);
      count++;
    }
  }
  ws.end();
  console.log(`✔ Successfully generated ${count} unique matchups to team_matchups.csv`);
}

// ─── SINGLE-TYPE CRAWLERS ──────────────────────────────────────────

async function crawlPlayerMatchupMode(inputFile, limitCount) {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║       MODE: CRAWL PLAYER MATCHUPS                   ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  if (!API_TOKEN) {
    console.error("✗ FATAL: SPORTMONKS_CRICKET_TOKEN not found in .env");
    process.exit(1);
  }
  const csvFile = path.join(__dirname, inputFile);
  if (!fs.existsSync(csvFile)) {
    console.error(`✗ FATAL: Input file not found: ${csvFile}`);
    process.exit(1);
  }

  // Read keywords from single-column CSV
  const allKeywords = [];
  await new Promise((resolve, reject) => {
    fs.createReadStream(csvFile, { encoding: "utf-8" })
      .pipe(csvParser())
      .on("data", (row) => {
        const kw = (row["Player Keyword"] || "").trim();
        if (kw) allKeywords.push(kw);
      })
      .on("end", resolve)
      .on("error", reject);
  });

  // Apply limit
  const keywords = limitCount > 0 ? allKeywords.slice(0, limitCount) : allKeywords;
  const totalRows = keywords.length;
  console.log(`📊 Total player matchups in file: ${allKeywords.length}`);
  console.log(`📊 Will crawl: ${totalRows}${limitCount > 0 ? ` (limited to ${limitCount})` : ''}\n`);

  // Resume: read already-processed keywords
  const processedKeywords = new Set();
  if (fs.existsSync(OUTPUT_PLAYERS)) {
    await new Promise((resolve, reject) => {
      fs.createReadStream(OUTPUT_PLAYERS, { encoding: "utf-8" })
        .pipe(csvParser())
        .on("data", (row) => {
          if (row.Keyword) processedKeywords.add(`player_${row.Keyword.trim()}`);
        })
        .on("end", resolve)
        .on("error", reject);
    });
  }
  console.log(`🔁 Already processed (will skip): ${processedKeywords.size}\n`);

  // Prepare output stream
  const isNew = !fs.existsSync(OUTPUT_PLAYERS) || processedKeywords.size === 0;
  const writePlayer = fs.createWriteStream(OUTPUT_PLAYERS, { flags: isNew ? "w" : "a", encoding: "utf-8" });
  if (isNew) writePlayer.write(CSV_HEADER_PLAYERS + "\n");

  const pLimit = (await import("p-limit")).default;
  const limit = pLimit(CONCURRENCY);
  let processedCount = 0;
  let successCount = 0;
  let errorCount = 0;
  let skippedNonCricket = 0;
  const startTime = Date.now();

  const tasks = keywords.map((kw) => {
    return limit(async () => {
      const resumeKey = `player_${kw}`;
      if (processedKeywords.has(resumeKey)) { processedCount++; return; }

      try {
        const resultObj = await processKeyword({ keyword: kw, type: "player" });
        processedCount++;
        if (resultObj === null) {
          skippedNonCricket++;
          console.log(`[Skip] ⏭ "${kw}" — ${processedCount}/${totalRows} (not found)`);
          return;
        }
        writePlayer.write(resultObj.csvRow + "\n");
        successCount++;
        console.log(`[Success] ✔ "${kw}" — ${processedCount}/${totalRows}`);
      } catch (err) {
        errorCount++;
        processedCount++;
        console.error(`[Error] ✗ "${kw}" — ${processedCount}/${totalRows} — ${err.message}`);
      }
    });
  });

  await Promise.all(tasks);
  await new Promise((resolve) => writePlayer.end(resolve));

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log();
  console.log(`═══════════════════════════════════════════════════════`);
  console.log(`  ✔ PLAYER MATCHUP CRAWL COMPLETE`);
  console.log(`  ─────────────────────────────────────────────────────`);
  console.log(`  Total:       ${totalRows}`);
  console.log(`  Success:     ${successCount}`);
  console.log(`  Skipped:     ${skippedNonCricket}`);
  console.log(`  Errors:      ${errorCount}`);
  console.log(`  Cache hits:  ${cacheHits}`);
  console.log(`  Time:        ${elapsed}s`);
  console.log(`  Output:      output_players.csv`);
  console.log(`═══════════════════════════════════════════════════════`);
}

async function crawlTeamMatchupMode(inputFile, limitCount) {
  console.log("╔══════════════════════════════════════════════════════╗");
  console.log("║       MODE: CRAWL TEAM MATCHUPS                     ║");
  console.log("╚══════════════════════════════════════════════════════╝\n");

  if (!API_TOKEN) {
    console.error("✗ FATAL: SPORTMONKS_CRICKET_TOKEN not found in .env");
    process.exit(1);
  }
  const csvFile = path.join(__dirname, inputFile);
  if (!fs.existsSync(csvFile)) {
    console.error(`✗ FATAL: Input file not found: ${csvFile}`);
    process.exit(1);
  }

  // Read keywords from single-column CSV
  const allKeywords = [];
  await new Promise((resolve, reject) => {
    fs.createReadStream(csvFile, { encoding: "utf-8" })
      .pipe(csvParser())
      .on("data", (row) => {
        const kw = (row["Team Keyword"] || "").trim();
        if (kw) allKeywords.push(kw);
      })
      .on("end", resolve)
      .on("error", reject);
  });

  // Apply limit
  const keywords = limitCount > 0 ? allKeywords.slice(0, limitCount) : allKeywords;
  const totalRows = keywords.length;
  console.log(`📊 Total team matchups in file: ${allKeywords.length}`);
  console.log(`📊 Will crawl: ${totalRows}${limitCount > 0 ? ` (limited to ${limitCount})` : ''}\n`);

  // Resume: read already-processed keywords
  const processedKeywords = new Set();
  if (fs.existsSync(OUTPUT_TEAMS)) {
    await new Promise((resolve, reject) => {
      fs.createReadStream(OUTPUT_TEAMS, { encoding: "utf-8" })
        .pipe(csvParser())
        .on("data", (row) => {
          if (row.Keyword) processedKeywords.add(`team_${row.Keyword.trim()}`);
        })
        .on("end", resolve)
        .on("error", reject);
    });
  }
  const processedScorecardMatchups = new Set();
  if (fs.existsSync(OUTPUT_SCORECARDS)) {
    await new Promise((resolve, reject) => {
      fs.createReadStream(OUTPUT_SCORECARDS, { encoding: "utf-8" })
        .pipe(csvParser())
        .on("data", (row) => {
          if (row.Matchup_ID) processedScorecardMatchups.add(row.Matchup_ID);
        })
        .on("end", resolve)
        .on("error", reject);
    });
  }
  console.log(`🔁 Already processed (will skip): ${processedKeywords.size}\n`);

  // Prepare output streams
  const isNewTeam = !fs.existsSync(OUTPUT_TEAMS) || processedKeywords.size === 0;
  const writeTeam = fs.createWriteStream(OUTPUT_TEAMS, { flags: isNewTeam ? "w" : "a", encoding: "utf-8" });
  if (isNewTeam) writeTeam.write(CSV_HEADER_TEAMS + "\n");

  const isNewSc = !fs.existsSync(OUTPUT_SCORECARDS) || processedScorecardMatchups.size === 0;
  const writeScorecard = fs.createWriteStream(OUTPUT_SCORECARDS, { flags: isNewSc ? "w" : "a", encoding: "utf-8" });
  if (isNewSc) writeScorecard.write(CSV_HEADER_SCORECARDS + "\n");

  const pLimit = (await import("p-limit")).default;
  const limit = pLimit(CONCURRENCY);
  let processedCount = 0;
  let successCount = 0;
  let errorCount = 0;
  let skippedNonCricket = 0;
  const startTime = Date.now();

  const tasks = keywords.map((kw) => {
    return limit(async () => {
      const resumeKey = `team_${kw}`;
      if (processedKeywords.has(resumeKey)) { processedCount++; return; }

      try {
        const resultObj = await processKeyword({ keyword: kw, type: "team" });
        processedCount++;
        if (resultObj === null) {
          skippedNonCricket++;
          console.log(`[Skip] ⏭ "${kw}" — ${processedCount}/${totalRows} (not found)`);
          return;
        }
        writeTeam.write(resultObj.csvRow + "\n");
        for (const scRow of resultObj.scorecardRows) {
          writeScorecard.write(scRow + "\n");
        }
        successCount++;
        console.log(`[Success] ✔ "${kw}" — ${processedCount}/${totalRows}`);
      } catch (err) {
        errorCount++;
        processedCount++;
        console.error(`[Error] ✗ "${kw}" — ${processedCount}/${totalRows} — ${err.message}`);
      }
    });
  });

  await Promise.all(tasks);
  await Promise.all([
    new Promise((resolve) => writeTeam.end(resolve)),
    new Promise((resolve) => writeScorecard.end(resolve))
  ]);

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log();
  console.log(`═══════════════════════════════════════════════════════`);
  console.log(`  ✔ TEAM MATCHUP CRAWL COMPLETE`);
  console.log(`  ─────────────────────────────────────────────────────`);
  console.log(`  Total:       ${totalRows}`);
  console.log(`  Success:     ${successCount}`);
  console.log(`  Skipped:     ${skippedNonCricket}`);
  console.log(`  Errors:      ${errorCount}`);
  console.log(`  Cache hits:  ${cacheHits}`);
  console.log(`  Time:        ${elapsed}s`);
  console.log(`  Output:      output_teams.csv`);
  console.log(`                output_scorecards.csv`);
  console.log(`═══════════════════════════════════════════════════════`);
}

// ─── ENTRY POINT ───────────────────────────────────────────────────

function printUsage() {
  console.log("╔══════════════════════════════════════════════════════════════════╗");
  console.log("║       SPORT VERSUS — CRICKET DATA TOOLKIT v3.0                  ║");
  console.log("╚══════════════════════════════════════════════════════════════════╝\n");
  console.log("Usage: node index.js --mode <mode> [options]\n");
  console.log("Available modes:\n");
  console.log("  crawl_teams             Fetch all teams from SportMonks API → all_teams.csv");
  console.log("  make_player_matchup     Generate player vs player combos → player_matchups.csv");
  console.log("    --min-matches <N>       Only include players with >= N career matches (default: 30)");
  console.log("  make_team_matchup       Generate team vs team combos → team_matchups.csv");
  console.log("  crawl_player_matchup    Crawl player stats from matchup CSV → output_players.csv");
  console.log("    --file <filename>       (Required) Input CSV with 'Player Keyword' column");
  console.log("    --limit <N>             Only crawl the first N matchups");
  console.log("  crawl_team_matchup      Crawl team stats + scorecards → output_teams.csv + output_scorecards.csv");
  console.log("    --file <filename>       (Required) Input CSV with 'Team Keyword' column");
  console.log("    --limit <N>             Only crawl the first N matchups");
  console.log();
  console.log("Examples:");
  console.log("  node index.js --mode crawl_teams");
  console.log("  node index.js --mode make_player_matchup --min-matches 50");
  console.log("  node index.js --mode make_team_matchup");
  console.log("  node index.js --mode crawl_player_matchup --file player_matchups.csv --limit 500");
  console.log("  node index.js --mode crawl_team_matchup --file team_matchups.csv --limit 100");
  console.log();
}

async function main() {
  const args = process.argv.slice(2);
  let mode = "";
  let minMatches = 0;
  let inputFile = "";
  let limitCount = 0;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--mode" && args[i+1]) {
      mode = args[i+1];
      i++;
    } else if (args[i] === "--min-matches" && args[i+1]) {
      minMatches = parseInt(args[i+1], 10);
      i++;
    } else if (args[i] === "--file" && args[i+1]) {
      inputFile = args[i+1];
      i++;
    } else if (args[i] === "--limit" && args[i+1]) {
      limitCount = parseInt(args[i+1], 10);
      i++;
    }
  }

  if (mode === "crawl_teams") {
    await crawlTeamsMode();
  } else if (mode === "make_player_matchup") {
    await makePlayerMatchupMode(minMatches);
  } else if (mode === "make_team_matchup") {
    await makeTeamMatchupMode();
  } else if (mode === "crawl_player_matchup") {
    if (!inputFile) {
      console.error("✗ FATAL: --file is required for crawl_player_matchup mode.");
      console.error("  Example: node index.js --mode crawl_player_matchup --file player_matchups.csv --limit 100");
      process.exit(1);
    }
    await crawlPlayerMatchupMode(inputFile, limitCount);
  } else if (mode === "crawl_team_matchup") {
    if (!inputFile) {
      console.error("✗ FATAL: --file is required for crawl_team_matchup mode.");
      console.error("  Example: node index.js --mode crawl_team_matchup --file team_matchups.csv --limit 100");
      process.exit(1);
    }
    await crawlTeamMatchupMode(inputFile, limitCount);
  } else {
    printUsage();
    process.exit(0);
  }
}

main().catch((err) => {
  console.error("✗ FATAL UNHANDLED ERROR:", err);
  process.exit(1);
});
