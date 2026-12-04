# Monyo Markets

Monyo Markets is a Slack prediction market bot. Use `/market` to create markets, trade YES or NO, and check the leaderboard.

Play credits. Can never be redeemed (maybe).

## Set up Slack

1. In [Slack API](https://api.slack.com/apps), choose **Create New App**, then **From a manifest**. Select your test workspace and paste [slack-manifest.yaml](slack-manifest.yaml).
2. In **Basic Information**, generate an app-level token with the `connections:write` scope.
3. In **Install App**, install the app to the workspace and copy the bot token. Invite the bot to the channel where you want it to post markets.

Only members of the market channel can play; admins always can. Add or remove players by inviting them to that channel or removing them from it. If you change the app's scopes, reinstall it from **Install App**.

The website shows names once the PER-794 lobby is deployed and the Slack app is reinstalled with `users:read`. Until then, it shows Slack user IDs.

Create a private `.env` file in Docker env-file format (`NAME=value`, one per line):

| Variable | Value |
| --- | --- |
| `SLACK_BOT_TOKEN` | Bot User OAuth Token from the workspace installation |
| `SLACK_APP_TOKEN` | App-level token with `connections:write` |
| `MARKET_CHANNEL_ID` | Slack channel ID where markets are posted |
| `ADMIN_USER_IDS` | Required Slack user IDs used to seed market admins and for rollback, separated by commas or spaces |
| `DATA_DIR` | State directory. Docker defaults to `/data`, so omit it from `.env` when using the commands below. |

## Run with Docker

```sh
docker build -t monyo-markets .
docker run -d --name monyo-markets --env-file .env -v monyo-data:/data monyo-markets
docker logs monyo-markets
docker restart monyo-markets
```

Use the same named volume when replacing the container to keep markets and balances.

A named volume needs no permission setup. Before bind-mounting a host directory at `/data`, run `sudo chown 1000:1000 <host dir>` so the container's `node` user can write to it.

## Market admins

On startup, the bot saves the IDs from `ADMIN_USER_IDS` into `state.json` if `admins` is missing or empty. Once populated, `admins` controls access. When the lists differ, the bot logs both by Slack user ID.

Before the first deploy, stop the bot and make a timestamped copy of `state.json`. Each load overwrites `state.json.bak`.

If you lose admin access, stop the bot, set `"admins": []` in `$DATA_DIR/state.json`, and restart. The bot seeds the list again from `ADMIN_USER_IDS`.

Keep `ADMIN_USER_IDS` set for rollback. The previous build uses that list for all admin checks. An admin added only in state loses access, and an ID removed only from state regains access. Before rolling back, match `ADMIN_USER_IDS` to the admins who should have access.

## Website

Add `https://monyo-markets.haslinsky.net/auth/callback` to the Slack app's redirect URLs. The site requests `openid profile` when a visitor signs in.

Create a separate private `.env.site` file:

| Variable | Value |
| --- | --- |
| `SITE_ORIGIN` | `https://monyo-markets.haslinsky.net` |
| `SLACK_WORKSPACE_URL` | Slack workspace HTTPS origin with a trailing slash, such as `https://creditlyspace.slack.com/` |
| `SLACK_CLIENT_ID` | Client ID from the Slack app's Basic Information |
| `SLACK_CLIENT_SECRET` | Client secret from the same Slack app |
| `SLACK_TEAM_ID` | Slack workspace ID |
| `MARKET_CHANNEL_ID` | Same channel ID as the bot |
| `SESSION_SECRET` | Random secret at least 32 bytes long |
| `DATA_DIR` | `/data` |
| `PORT` | `8080` |

Set the Cloudflare tunnel's public hostname service to `http://monyo-site:8080` and put its `TUNNEL_TOKEN` in a private `.env.cloudflared` file. The site and cloudflared share a Docker network. The site mounts the bot volume read-only and publishes no host port.

```sh
docker network create monyo-site-net
docker run -d --name monyo-cloudflared --network monyo-site-net --env-file .env.cloudflared \
  cloudflare/cloudflared:latest tunnel --no-autoupdate run
docker run -d --name monyo-site --network monyo-site-net --env-file .env.site \
  -v monyo-data:/data:ro monyo-markets node src/site.ts
```

The site needs an existing `state.json` to start. It refuses everyone once the last successful channel member read is more than three minutes old.

## Restore from backup

Stop the bot and save a copy of the current state before replacing it. The copy and the restored file stay on the named volume.

```sh
docker stop monyo-markets
docker run --rm -v monyo-data:/data --entrypoint sh monyo-markets -c \
  'set -eu; cd /data; test -s state.json.bak; if [ -e state.json ]; then cp state.json "state.json.before-restore.$(date +%s)"; fi; cp state.json.bak state.json.restore; mv state.json.restore state.json'
docker start monyo-markets
```

## Develop separately

Create a separate Slack app and use its own bot and app tokens for development. Socket Mode splits events across connections to the same app, so a development instance using the same app can take events meant for the running bot.

The idea came from [katherineworden/prediction-bot](https://github.com/katherineworden/prediction-bot) (MIT).

## Tests

Run `npm test` and `npx tsc --noEmit`. Run `node --test test/admin-rollback.ts` separately in a checkout containing commit `67d35c4`. That test uses the previous engine to load and save the current state file.
