# AuctionCalc Pro

AI-powered vehicle auction bid calculator with real VIN decoding and market analysis.

## Quick Start

```bash
# 1. Unzip the project
unzip auction-calc-pro.zip
cd auction-calc-app

# 2. Install dependencies
npm install

# 3. Run it
npm run dev
```

Opens at **http://localhost:3000** — VIN decode works immediately.

## Features

- **VIN Decode** — Direct NHTSA API call (free, no key needed)
- **Market Analysis** — Local algorithm estimates vehicle value by class, age, mileage
- **Cost Tracking** — Repair, parts, auction fees, transport, floor plan
- **Bid Ceilings** — ROI-based retail + profit-based wholesale exit strategies
- **Deal Queue** — Save and compare multiple vehicles
- **Auction Detail Page** — Full breakdown with listing URL, notes, won/lost tracking
- **Portfolio** — Track won deals and validate your strategy over time

## Optional: Live AI Market Data

For Claude-powered web search pricing (much more accurate), create a `.env` file:

```
VITE_ANTHROPIC_KEY=sk-ant-your-key-here
```

Without this, the app uses a built-in pricing algorithm based on vehicle class,
age, and mileage. It's solid for estimates but won't have real listing data.

## Tech Stack

- React 18 + Vite
- NHTSA VIN API (free government API)
- Anthropic Claude API (optional, for live market search)
- localStorage for deal persistence
- Canvas API for particle effects
