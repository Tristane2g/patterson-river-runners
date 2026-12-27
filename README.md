# Pelican Trot: Patterson River Runners website

Node 22.13 or later, no other packages.

    ORGANISER_PASSWORD=choose-one npm start     # http://localhost:3000
    npm test

- The next Tuesday and the calendar files come from `calendar.js`. There is no sign-up for Tuesdays.
- People can check or withdraw their own entry from the device they entered on.
- Public pages: `/`, `/tuesday-run`, `/pelican-trot`, `/start-list`, `/enter`. `/organiser` is the start sheet, edits, print, CSV and settings (notice, meeting spot, open or close entries).
- Entries are kept in one SQLite file in `DATA_DIR` (default `./data`). On Railway, attach a volume; its path is picked up automatically. Without a volume, entries are lost on every deploy.
- Set `ORGANISER_PASSWORD` on the host. Never commit it.
- Starts are rounded to 20 seconds (`RACE.gap`), so groups are never closer than that.
- The slowest entrant starts at 9:00 and sets everyone's time. Times are estimates until entries are closed on `/organiser`.
- The start-time formula is in `public/handicap.js`. Pages are in `pages/`; the race date is text there, in `public/site.js` and in the page descriptions in `server.js`.

## Pelican Trot timing
Entries close by themselves at 8:30am on Sunday 3 January 2027 (`CLOSES_AT` in `public/handicap.js`), or sooner if an organiser unticks "Entries are open". Next year, change the dates there, in `calendar.js` and in `pages/`.
After the run, type finish times under Results on the organiser page and tick "Show results on the website". They appear at `/results`.

## Address
The site lives at https://pattersonriverrunners.com, set by the `SITE_URL` variable in Railway. Every other address redirects there.

## Finish line

- `/start-clock` counts each runner off, however close together they are. `/start-clock#practice` shows it with a pretend crowd. `/finish-line` (organisers) is one big button, tapped once per finisher. Each finisher gets the next numbered card, scans it and picks their name. Results then show at `/results` by themselves.
- Card addresses are `/c/<number>-<code>`. The codes come from a secret kept in the database, so cards printed for one database don't work with another. `/finish-cards` prints them (organisers only). `public/qrcode.js` is qrcode-generator 1.4.4 by Kazuhiko Arase, MIT licence, unchanged.
- Anything tapped or scanned before `CLOSES_AT` is practice and never reaches the results.
