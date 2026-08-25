# WhereTo backend

Small proxy so the app can search real Google Places data without putting an
API key in the browser.

## Setup

1. In Google Cloud Console: create/select a project, enable **Places API
   (New)**, then create an API key under APIs & Services -> Credentials.
   (Restrict it to the Places API for safety.)
2. `cp .env.example .env` and paste your key in.
3. `npm install`
4. `npm start` — runs on `http://localhost:3001`.

## What it does

- `POST /api/search` — takes your filters (location, radius, cuisine, price,
  min rating) and returns a simplified list of places: name, rating, price
  tier, address, a photo URL, and a ready-to-open Google Maps navigation link.
- `GET /api/photo?name=...` — proxies place photos so the key never appears
  in an `<img src>`.

## Free tier

Google's per-SKU free monthly allowance easily covers a small friend group's
usage (thousands of calls/month free on the relevant SKU). Set a budget
alert in Cloud Console anyway so you'd know immediately if anything
unexpected happened.

## Connecting the app

In `pick-for-us.jsx`, set `API_BASE` to wherever this is running (
`http://localhost:3001` while developing, or your deployed URL later).
