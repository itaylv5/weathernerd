# weathernerd

A live 3D Earth. Click or search anywhere for a forecast blended from up to eight weather services and corrected with nearby station readings.

```bash
npm install
npm run build   # makes weathernerd.html: open it in a browser
npm test        # needs: pip install playwright pillow psutil && playwright install chromium
```

Every push to `main` is unit tested, built and published to GitHub Pages. Turn that on once under Settings > Pages > Source: GitHub Actions.

For personal, non-commercial use: the free weather feeds require it. Not for safety decisions. See [HANDOFF.md](HANDOFF.md) for how it works and the data credits.
