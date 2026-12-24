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

## Code

No build step and no dependencies. Everything in `public/` is served as is.

| File | Job |
|---|---|
| `js/logic.js` | All calculations, no DOM (tested) |
| `js/vision.js` | Photo reading with Claude |
| `js/store.js` | Storage: the claude.ai page database, or `localStorage` elsewhere |
| `js/chart.js` | Scatter plot |
| `js/app.js` | Screens and forms |

```bash
npm test
npm start   # http://localhost:8080
```

## Where it runs

It is made to be published as a claude.ai artifact, with the capabilities
`db`, `sample` (`images: true`), `downloads` and `ui`. Photo reading then uses the viewer's own Claude account and
needs no API key, and the log is the same on every device. Opened from any other host the app still works, but with
typed values only and data kept in that one browser.
