# Radio station logos

Free, public collection of radio station logos, served at
`https://radio-logos.broadcastatlas.com/stations/<station-id>.<ext>` using
[Radio Browser](https://www.radio-browser.info/) station IDs.

To change a logo on Broadcast Atlas, fix it in this collection first. The site
takes published changes the next morning and serves its own saved copy,
including a small version. Human-made pictures in `made/<station-id>.png` are
a last choice after `stations/`; the daily public manifest indexes them too.

You can fill in or replace radio logos in a whole playlist right in your browser with
**[Fix my logos on Broadcast Atlas](https://broadcastatlas.com/fix-logos)**, or
[search by station name, country, or Radio Browser ID and copy a logo address](https://radio-logos.broadcastatlas.com/).

<!-- coverage:start -->
Hosted: **20,772 radio station logos** (83,195 stations in Radio Browser; 1035 recently missing, 0 taken down).
<!-- coverage:end -->

## Add a radio station logo

Anyone can add a missing radio station logo to `stations/` with a pull request —
no Git needed, right on GitHub's website. See [CONTRIBUTING.md](CONTRIBUTING.md)
for the step-by-step guide, or
[attach the picture in an issue](https://github.com/GoodyGoodyGoody/radio-logos/issues/new?template=add-logo.yml).

- Files are named by Radio Browser station UUID, for example
  `stations/962c5f9e-0601-11e8-ae97-52543be04c81.png`.
- Live address: `https://radio-logos.broadcastatlas.com/stations/<name>`.
- Rules: PNG, JPEG, or WebP (checked by file contents), at most 500 KB,
  100 to 2,000 pixels a side, no SVG and no animation, and only the station's
  own current logo.

## How this collection is maintained

Seeded from stored logos and maintained daily on GitHub's servers by
[Broadcast Atlas](https://broadcastatlas.com). The daily workflow reads Radio
Browser's public station list, fetches logos for new stations (at most 1,000
requests per run, at most one request per second, backing off per host on HTTP
429, retrying confirmed 404/410 removals at most weekly), and skips placeholders,
generated `ui-avatars.com` icons, pictures smaller than 48 px on their longer
side, and empty pictures.

It never changes a picture that a person added or fixed, and never deletes or
re-adds a taken-down or removed file. Only the default GitHub workflow token is
used.

## Addresses and index

- Station logos: `https://radio-logos.broadcastatlas.com/stations/`
- Search page: `https://radio-logos.broadcastatlas.com/`
- GitHub raw prefix: `https://raw.githubusercontent.com/GoodyGoodyGoody/radio-logos/main/stations/`
- [index.csv](index.csv): filename, Radio Browser station ID, station names,
  countries, detected format, dimensions when available, byte count, SHA256,
  source address (`source_url`), and origin (`from the station` or `sent in`).
  Multiple values are separated by ` | `; CSV fields are quoted. Labels that
  start with spreadsheet formula characters have a leading apostrophe for safe
  viewing.
- [manifest.json](manifest.json): the same station logo records as JSON,
  without spreadsheet escaping.

GitHub Pages allows a
[published site up to 1 GB](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits);
our updater enforces a 980 MB budget before publication, including `stations/`,
the search page, and index files. To make sure people's additions and fixes
always fit, the automatic daily job stops adding new logos once the collection
is within 40 MB of the 980 MB limit (at 940 MB), says so in the run's output,
and leaves the rest pending. Below 20 MB remaining it prints a warning and
still succeeds.

## Owners and takedowns

Logos are trademarks of their respective owners. They are hosted only so radio
players, directories, and playlists have reliable logo addresses; no ownership
or endorsement is claimed. Please send takedown requests to
**info@broadcastatlas.com**, identifying the logo address
(`radio-logos.broadcastatlas.com/stations/...`);
[what to write is on Broadcast Atlas](https://broadcastatlas.com/takedown#logos). We honor requests by removing
the file and listing its path in [takedowns.json](takedowns.json), which
permanently prevents re-adding. No requester details are published. Old Git
history and third-party caches may retain copies; contact us if removal from
those is also needed.
