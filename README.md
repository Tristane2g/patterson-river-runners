# Pelican Trot: Patterson River Runners website

Node 22.13 or later, no other packages.

    ORGANISER_PASSWORD=choose-one npm start     # http://localhost:3000
    npm test

- `/` is the public site. `/organiser` is the start sheet, edits, print, CSV and settings (meeting spot, open or close entries).
- Entries are kept in one SQLite file in `DATA_DIR` (default `./data`). On Railway, attach a volume; its path is picked up automatically. Without a volume, entries are lost on every deploy.
- Set `ORGANISER_PASSWORD` on the host. Never commit it.
- The slowest entrant starts at 9:00 and sets everyone's time. Times are estimates until entries are closed on `/organiser`.
- The start-time formula is in `public/handicap.js`. The race date is text in `public/index.html` and `public/site.js`.
