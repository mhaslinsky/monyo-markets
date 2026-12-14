# Monyo Markets

Monyo Markets is a Slack prediction market bot. Use `/market` to create markets, trade YES or NO, and check the leaderboard.
Admins can use `/market moderator add @user`, `/market moderator remove @user`, and `/market moderator list`. Add and remove also accept a Slack member ID.

Play credits. Can never be redeemed (maybe).
Get up to 100 a week, until you have 2,000.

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
| `SLACK_USER_TOKEN` | Optional User OAuth Token (`xoxp-`) for daily market reads |
| `SLACK_APP_TOKEN` | App-level token with `connections:write` |
| `SITE_ORIGIN` | Optional HTTPS origin for links in market posts, such as `https://monyo-markets.haslinsky.net` |
| `MARKET_CHANNEL_ID` | Slack channel ID where markets are posted |
| `LIQUID_API_KEY` | Required for market creation. Without it, every create is refused. |
| `ADMIN_USER_IDS` | Required Slack user IDs used to seed market admins and for rollback, separated by commas or spaces |
| `DATA_DIR` | State directory. Docker defaults to `/data`, so omit it from `.env` when using the commands below. |
| `DAILY_MARKET` | `off` (default), `on` to post, or `dry` to log a proposal |
| `DAILY_MARKET_HOUR` | Eastern hour to start on weekdays, from 0 to 23 (default 10) |
| `DAILY_MARKET_PICKER` | Slack user ID who picks the daily market from a DM of candidates. Nothing posts unless they tap one, and unpicked candidates expire at midnight Eastern. Unset posts the top candidate right away |
| `MODEL_HELPER_URL` | Model helper URL (default `http://host.docker.internal:48765`) |
| `MODEL_HELPER_TOKEN` | Required with daily markets enabled |
| `PARALLEL_API_KEY` | Optional Parallel search key. Daily markets also read the last two days of fintech news. |

Reinstall the Slack app after updating its manifest. With `SLACK_USER_TOKEN`,
daily markets can read up to 40 public channels without joining them, starting
with the largest. Without it, invite the bot to the public channels it should
read. The job looks back up to 24 hours for top-level messages.

For outage proposals about GitHub, OpenAI, or Cloudflare, the bot reads the
service's public Statuspage API directly. It counts major and critical incidents
in rolling seven-day windows and picks the threshold with a historical hit rate
closest to 50%. Betting closes about 24 hours after posting, when the seven-day
count begins. The criteria link to the service's history and summarize the line.
The bot skips the proposal if the feed fails or covers fewer than 14 days.

Run one pass immediately with `node apps/bot/src/daily-market/run-once.ts`.
Use a state directory that the running bot has released. The manual run bypasses
the weekday and hour checks. It shares the posting limit of one run per Eastern
date. Dry mode leaves the date available for a posting run.

## Run with Docker

```sh
docker build -t monyo-markets .
docker network create monyo-bot-egress
docker run -d --name monyo-markets --network monyo-bot-egress --env-file .env -v monyo-data:/data monyo-markets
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
| `MODEL_HELPER_URL` | Optional. Model helper origin, such as `http://host.docker.internal:48765`. |
| `MODEL_HELPER_TOKEN` | Optional. Helper bearer token. Set both helper variables to enable Ask Bonyo. |

Set the Cloudflare tunnel's public hostname service to `http://monyo-site:8080` and put its `TUNNEL_TOKEN` in a private `.env.cloudflared` file. The site and cloudflared share a Docker network. The site mounts the bot volume read-only and publishes no host port.

```sh
docker build -f apps/site/Dockerfile -t monyo-site .
docker network create monyo-site-net
docker run -d --name monyo-cloudflared --network monyo-site-net --env-file .env.cloudflared \
  cloudflare/cloudflared:latest tunnel --no-autoupdate run
docker run -d --name monyo-site --network monyo-site-net --env-file .env.site \
  -v monyo-data:/data:ro monyo-site
```

The site reads `state.json` from the bot volume when serving market data. It refuses everyone once the last successful channel member read is more than three minutes old.

## Website action listener

Deploy the bot first. Omit both variables to keep the listener off.

| Variable | Value |
| --- | --- |
| `ACTION_PORT` | Private listener port, for example `8081` |
| `ACTION_HOST` | Site only. Bot name on the action network. Defaults to `monyo-smoke`. |
| `ACTION_SECRET` | Shared bot and site secret of at least 32 bytes. Generate it separately from `SESSION_SECRET`. |

Create an internal network for the bot and site only. Recreate the bot with the same data volume and its own egress network. Attach the site after the bot starts, then deploy the site client. Keep the tunnel on `monyo-site-net` with the site. The bot uses only `monyo-bot-egress` and `monyo-action-net`.

```sh
docker network inspect monyo-bot-egress >/dev/null 2>&1 || docker network create monyo-bot-egress
docker network create --internal monyo-action-net
docker stop monyo-markets
docker rm monyo-markets
docker create --name monyo-markets --network monyo-bot-egress --env-file .env -v monyo-data:/data monyo-markets
docker network connect monyo-action-net monyo-markets
docker start monyo-markets
# Wait for "Bolt connected in Socket Mode" in the bot logs.
docker network connect monyo-action-net monyo-site
```

Reconnect any replacement site container to `monyo-action-net`. Set `ACTION_HOST=monyo-markets` for the example container above. The site sends `POST http://<ACTION_HOST>:<ACTION_PORT>/action` with `Content-Type: application/json`. The body has exactly `kind: "balance"`, `actorId` (Slack user ID), `requestId` (lowercase UUID), and `at` (epoch milliseconds). Derive a 32-byte signing key with HKDF-SHA256 from the UTF-8 `ACTION_SECRET`, an empty salt, and UTF-8 info `monyo action channel v1`. Send the hex HMAC-SHA256 in `X-Action-Signature`, signing `v1\nPOST\n/action\n` followed by the exact body bytes. A successful response has `kind: "ok"`, `player` (null means no player yet), and `revision`. Other result kinds are `refused`, `failed`, and `outcome-unknown`. Only refusals carry display text.

Check the listener before enabling the site client. Use the configured port in place of 8081.

```sh
docker port monyo-markets   # Expect empty output.
docker network inspect monyo-action-net --format '{{range .Containers}}{{println .Name}}{{end}}'
docker exec monyo-site node -e 'fetch("http://monyo-markets:8081/action", {method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}).then(reply => { if (reply.status !== 401) process.exitCode = 1; })'
bot_action_ip=$(docker inspect -f '{{(index .NetworkSettings.Networks "monyo-action-net").IPAddress}}' monyo-markets)
test -n "$bot_action_ip" && for network in bridge monyo-site-net; do
  docker run --rm --network "$network" --entrypoint node monyo-markets -e 'fetch(process.argv[1], {signal:AbortSignal.timeout(3000)}).then(() => { process.exitCode = 1; }, error => console.log(error.name))' "http://$bot_action_ip:8081/action" || { echo "Isolation check failed on $network"; break; }
done
curl -sS -i --max-time 3 -H 'Content-Type: application/json' -d '{}' "http://$bot_action_ip:8081/action"
curl -sS -i -H 'Content-Type: application/json' -d '{}' https://monyo-markets.haslinsky.net/action
```

Expect exactly the bot and site on the action network. Both throwaway containers must fail to connect. The Docker host should get a connection failure or HTTP 401. Through the tunnel, an unsigned POST to the bot path or the site probe must return neither a 2xx status nor listener JSON. After deployment, test the site probe from the tunnel:

```sh
curl -sS -i --max-time 3 -d 'csrf=invalid' https://monyo-markets.haslinsky.net/probe/balance
```

Expect 401 without a session. In a signed-in member's browser, open `/probe/balance`, select **Check balance**, and confirm the redirected page shows the member's balance or "No player yet". Verify the tunnel origin still points to `http://monyo-site:8080` and its container has no action-network attachment.

For rollback, remove `ACTION_HOST`, `ACTION_PORT`, and `ACTION_SECRET` from the site configuration and restart the site before replacing the bot. Keep `ADMIN_USER_IDS` set and retain the state volume. The previous bot preserves the revision on save. Deploy the site rollback alongside the bot rollback if it expects the revision to advance.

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

Shared website styles and theme tokens live in `apps/site/app/globals.css`. The standalone HTML pages use `apps/site/public/plain.css`.

The idea came from [katherineworden/prediction-bot](https://github.com/katherineworden/prediction-bot) (MIT).

## Tests

Run `npm test` and `npx tsc --noEmit`. The test suite needs Git commits `67d35c4` and `824f627` to verify that previous builds can load and save the current state file. Fetch both if your checkout is shallow.
