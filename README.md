# Banter Counter Discord Bot

Small Discord bot that counts configured friendly-banter keywords directed at one configured person.

It does not try to detect abuse automatically. You configure:

- the target Discord user ID
- optional target aliases or nicknames
- the words you want counted

## Setup

1. Create a Discord application and bot in the Discord Developer Portal.
2. Enable the bot's `MESSAGE CONTENT INTENT`.
3. Invite the bot to your server with permissions to read messages and send messages.
4. Install dependencies:

```bash
npm install
```

5. Create local config files:

```bash
cp .env.example .env
cp config.example.json config.json
```

6. Put your bot token in `.env`.
7. Edit `config.json`.
8. Start the bot:

```bash
npm start
```

## Commands

```text
!banterstats
!banterhelp
```

## Privacy Notes

By default the bot stores counts, keyword totals, and timestamps only. It does not store message text.

When `replyOnMatch` is enabled, the bot replies when a configured keyword is counted.

Set `storeRecentExamples` to `true` only if everyone involved is comfortable with storing message IDs for audit/debugging.
