# Pelican Trot: Patterson River Runners website

Node 22.13 or later, no other packages.

    ORGANISER_PASSWORD=choose-one npm start     # http://localhost:3000
    npm test

- The next Tuesday, the names for it and the calendar files come from `calendar.js`. Names clear themselves at 7am each Tuesday.
- People can check or withdraw their own entry from the device they entered on.
- Public pages: `/`, `/tuesday-run`, `/pelican-trot`, `/start-list`, `/enter`. `/organiser` is the start sheet, edits, print, CSV and settings (notice, meeting spot, open or close entries).
- Entries are kept in one SQLite file in `DATA_DIR` (default `./data`). On Railway, attach a volume; its path is picked up automatically. Without a volume, entries are lost on every deploy.
- Set `ORGANISER_PASSWORD` on the host. Never commit it.
- The slowest entrant starts at 9:00 and sets everyone's time. Times are estimates until entries are closed on `/organiser`.
- The start-time formula is in `public/handicap.js`. Pages are in `pages/`; the race date is text there, in `public/site.js` and in the page descriptions in `server.js`.
