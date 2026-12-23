# Contributing

Bug reports, ideas and pull requests are welcome.

## Report something that looks wrong

Open an issue with the address from your browser: the part after `#` holds the exact place and camera. A screenshot and the look you used (Standard, Night, …) help too.

Is a street or building itself wrong or missing? Fix it on [OpenStreetMap](https://www.openstreetmap.org). It then reaches this map, and every other one, with the next data update.

## Change the code

1. Fork the repository and run `npm install`, then `npm run dev`.
2. Keep the change small, and add a test in `tests/` when it changes how something is worked out.
3. Run `npm test` and `npm run build`. Both have to pass.
4. Open a pull request that says what changed, with a picture before and after if it can be seen.

## New data sources

Say under which licence the data is published and link to it. Sources that forbid this use, or that need automated reading of commercial satellite photos, cannot be added.
