# Fuel tracker

A phone web app for plug-in hybrid cars. Photograph the odometer with a petrol receipt, or the odometer with
the electricity meter at home; the numbers are read from the photos, saved and charted. Photos are never stored.

## How averages work

An average is worked out at every petrol fill, from one full tank to the next:

- **L/100 km**: litres put in at this fill, divided by the distance since the last full tank.
- **kWh/100 km**: all charges logged over that same distance.
- A part fill is carried into the next full tank. "I forgot to log a fill" restarts the count.

A charge's kWh is the meter reading minus the previous reading of the same meter. If the meter also counts the rest
of the house, add the reading from before charging, or type the kWh. Cars charged on the same meter share its
readings, so each car gets only its own part.

A car can start with its current mileage, also from a photo. If the tank was full at that moment, the first average
comes at the next fill.

## Run it on Netlify

`netlify.toml` holds the settings. In Netlify, under the project's environment variables, add:

| Variable | Needed | What it is |
|---|---|---|
| `APP_PASSWORD` | yes | The password for the app, 10 characters or more. Everyone with it sees the same log. |
| `ANTHROPIC_API_KEY` | only without Netlify's AI Gateway | Your own Claude API key. The gateway sets this by itself. |
| `PHOTO_MODEL` | no | Another Claude model for reading photos. |

Then deploy again. The log is kept in Netlify Blobs. Without `APP_PASSWORD` the app still works, with typed values
kept in one browser; those move over at the first sign-in.

## Run it on claude.ai

Publish `public/` as an artifact with the capabilities `db`, `sample` (`images: true`), `downloads` and `ui`. Photos are
then read with the viewer's own Claude account. The two versions do not share data.

## Code

No build step. `public/` is served as is.

| File | Job |
|---|---|
| `public/js/logic.js` | All calculations, no DOM |
| `public/js/prompts.js`, `vision.js` | Photo reading with Claude |
| `public/js/store.js` | Storage: claude.ai database, `/api/data`, or `localStorage` |
| `public/js/chart.js`, `app.js` | Scatter plot, screens and forms |
| `netlify/functions/` | `login`, `data` (the log), `photo` (reads a photo, stores nothing) |

```bash
npm install
npm test
npm start   # http://localhost:8080, without the server part
```
