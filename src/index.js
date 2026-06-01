import 'dotenv/config';
import { Client, GatewayIntentBits, Partials } from 'discord.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const configPath = path.join(rootDir, 'config.json');
const dataDir = path.join(rootDir, 'data');
const storePath = path.join(dataDir, 'counts.json');

const token = process.env.DISCORD_TOKEN;

if (!token) {
  console.error('Missing DISCORD_TOKEN. Copy .env.example to .env and add your bot token.');
  process.exit(1);
}

const config = await loadConfig();
const store = await loadStore();

startHealthServer();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});


function startHealthServer() {
  const port = process.env.PORT;
  if (!port) return;

  createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("Banter counter bot is running.\n");
  }).listen(Number(port), () => {
    console.log(`Health server listening on port ${port}`);
  });
}

client.once('ready', () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on('messageCreate', async (message) => {
  if (!config.countBots && message.author.bot) return;
  if (!message.guild || !message.content) return;

  const content = normalize(message.content);

  if (content.startsWith(config.commandPrefix)) {
    await handleCommand(message);
    return;
  }

  const targetMatched = isTargetedMessage(message, content);
  if (!targetMatched) return;

  const matchedKeywords = findKeywords(content);
  if (matchedKeywords.length === 0) return;

  const guildId = message.guild.id;
  const userId = message.author.id;
  const userStats = getUserStats(guildId, userId);

  userStats.total += 1;
  userStats.lastSeenAt = new Date().toISOString();

  for (const keyword of matchedKeywords) {
    userStats.keywords[keyword] = (userStats.keywords[keyword] ?? 0) + 1;
  }

  if (config.storeRecentExamples) {
    userStats.recentExamples.unshift({
      at: userStats.lastSeenAt,
      channelId: message.channel.id,
      messageId: message.id,
      matchedKeywords
    });
    userStats.recentExamples = userStats.recentExamples.slice(0, config.maxRecentExamples);
  }

  await saveStore();

  if (config.replyOnMatch) {
    const targetName = await getTargetDisplayName(message);
    await message.reply(`${targetName} got abused! hahahahahaha`);
  }
});

async function handleCommand(message) {
  const [rawCommand] = message.content
    .slice(config.commandPrefix.length)
    .trim()
    .split(/\s+/);

  const command = rawCommand?.toLowerCase();

  if (command === 'banterstats') {
    await message.reply(formatStats(message.guild.id));
    return;
  }

  if (command === 'banterhelp') {
    await message.reply(
      [
        '`!banterstats` shows the current count.',
        'The bot counts messages that mention the configured target or alias and include a configured keyword.'
      ].join('\n')
    );
  }
}

function isTargetedMessage(message, normalizedContent) {
  if (message.mentions.users.has(config.targetUserId)) return true;

  return config.targetAliases.some((alias) => {
    const normalizedAlias = normalize(alias);
    return normalizedAlias && containsWord(normalizedContent, normalizedAlias);
  });
}

function findKeywords(normalizedContent) {
  const matches = new Set();

  for (const keyword of config.abuseKeywords) {
    const normalizedKeyword = normalize(keyword);
    if (normalizedKeyword && containsWord(normalizedContent, normalizedKeyword)) {
      matches.add(normalizedKeyword);
    }
  }

  return [...matches];
}

async function getTargetDisplayName(message) {
  const mentionedUser = message.mentions.users.get(config.targetUserId);
  if (mentionedUser) return mentionedUser.username;

  try {
    const member = await message.guild.members.fetch(config.targetUserId);
    return member.displayName;
  } catch {
    return config.targetAliases[0] ?? 'Target';
  }
}

function containsWord(text, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\W)${escaped}(?=\\W|$)`, 'i').test(text);
}

function getUserStats(guildId, userId) {
  store.guilds[guildId] ??= { users: {} };
  store.guilds[guildId].users[userId] ??= {
    total: 0,
    keywords: {},
    recentExamples: [],
    lastSeenAt: null
  };
  return store.guilds[guildId].users[userId];
}

function formatStats(guildId) {
  const guildStats = store.guilds[guildId];

  if (!guildStats || Object.keys(guildStats.users).length === 0) {
    return 'No banter counted yet.';
  }

  const rows = Object.entries(guildStats.users)
    .sort(([, a], [, b]) => b.total - a.total)
    .slice(0, 10)
    .map(([userId, stats], index) => {
      const topKeyword = Object.entries(stats.keywords).sort(([, a], [, b]) => b - a)[0];
      const keywordText = topKeyword ? `, top word: ${topKeyword[0]} (${topKeyword[1]})` : '';
      return `${index + 1}. <@${userId}>: ${stats.total}${keywordText}`;
    });

  return ['Banter count leaderboard:', ...rows].join('\n');
}

function normalize(value) {
  return value.toLowerCase().trim();
}

async function loadConfig() {
  const defaults = {
    targetUserId: '',
    targetAliases: [],
    abuseKeywords: [],
    commandPrefix: '!',
    replyOnMatch: true,
    countBots: false,
    storeRecentExamples: false,
    maxRecentExamples: 10
  };
  let fileConfig = {};

  try {
    const raw = await readFile(configPath, 'utf8');
    fileConfig = JSON.parse(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw error;
    }

    if (!process.env.TARGET_USER_ID) {
      console.error('Missing config.json or TARGET_USER_ID environment variable.');
      process.exit(1);
    }
  }

  const parsed = applyEnvironmentConfig({ ...defaults, ...fileConfig });
  validateConfig(parsed);
  return parsed;
}

function applyEnvironmentConfig(value) {
  value.targetUserId = process.env.TARGET_USER_ID || value.targetUserId;
  value.targetAliases = parseList(process.env.TARGET_ALIASES, value.targetAliases);
  value.abuseKeywords = parseList(process.env.ABUSE_KEYWORDS, value.abuseKeywords);
  value.commandPrefix = process.env.COMMAND_PREFIX || value.commandPrefix;
  value.replyOnMatch = parseBoolean(process.env.REPLY_ON_MATCH, value.replyOnMatch);
  value.countBots = parseBoolean(process.env.COUNT_BOTS, value.countBots);
  value.storeRecentExamples = parseBoolean(process.env.STORE_RECENT_EXAMPLES, value.storeRecentExamples);
  value.maxRecentExamples = Number.parseInt(process.env.MAX_RECENT_EXAMPLES ?? value.maxRecentExamples, 10);
  return value;
}

function parseList(raw, fallback) {
  if (!raw) return fallback;
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolean(raw, fallback) {
  if (raw === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function validateConfig(value) {
  const requiredArrays = ['targetAliases', 'abuseKeywords'];

  if (!value.targetUserId || typeof value.targetUserId !== 'string') {
    throw new Error('config.json must include targetUserId as a string.');
  }

  for (const key of requiredArrays) {
    if (!Array.isArray(value[key])) {
      throw new Error(`config.json must include ${key} as an array.`);
    }
  }

  value.commandPrefix ??= '!';
  value.replyOnMatch ??= true;
  value.countBots ??= false;
  value.storeRecentExamples ??= false;
  value.maxRecentExamples ??= 10;
}

async function loadStore() {
  await mkdir(dataDir, { recursive: true });

  try {
    const raw = await readFile(storePath, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { guilds: {} };
    }

    throw error;
  }
}

async function saveStore() {
  await writeFile(storePath, JSON.stringify(store, null, 2));
}

client.login(token);
