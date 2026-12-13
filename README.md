# 🪶 Hornbill

![Hornbill Logo](.github/assets/hornbill_240.png)

[![CI](https://github.com/tubruk/hornbill/actions/workflows/ci.yml/badge.svg)](https://github.com/tubruk/hornbill/actions/workflows/ci.yml)
[![Docker Build](https://github.com/tubruk/hornbill/actions/workflows/docker.yml/badge.svg)](https://github.com/tubruk/hornbill/actions/workflows/docker.yml)
[![Docker Image](https://img.shields.io/badge/docker%20image-ghcr.io-blue?logo=docker&logoColor=white)](https://github.com/tubruk/hornbill/pkgs/container/hornbill)
[![codecov](https://codecov.io/gh/tubruk/hornbill/graph/badge.svg)](https://codecov.io/gh/tubruk/hornbill)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)
[![Bun](https://img.shields.io/badge/Bun-%231A202C.svg?style=flat&logo=bun&logoColor=white)](https://bun.sh)


## 🧐 What is Hornbill?

[Hornbill](https://en.wikipedia.org/wiki/Hornbill) (known as **Rangkong** or **Enggang** in [Indonesia](https://id.wikipedia.org/wiki/Rangkong)) is a **self‑hosted personal bill tracker** built to run in a single Docker container. Unlike standard bill trackers that treat every month identically, Hornbill helps you track recurring bills aligned with your actual **payday salary cycles**, upcoming due dates, and payment history.

## 💡 Key Features

- **💰 Payday Salary Cycle Alignment** – Track and plan recurring bills around your real income schedule rather than arbitrary calendar months, complete with automatic weekend and holiday adjustments.
- **🤖 AI Agent, CLI & API Integrations** – Built for automation with an official CLI, native AI agent skills (`hornbill skill install`), and interactive API documentation.
- **🗓️ Calendar View & Feed** – Visualize upcoming due dates alongside payday boundaries on an interactive monthly calendar, or subscribe via an iCal/ICS feed.
- **📅 Dynamic Recurrence Anchoring** – Flexible recurrence rules (monthly, yearly, custom intervals) with options to calculate next due dates from either the due date or actual payment date.
- **📋 Bill Details & Payment History** – Dedicated bill view with payment history, statistics, and payment tracking.
- **📱 Responsive PWA** – Installable web app optimized for both mobile and desktop screens.
- **🐋 Lightweight Single-Container Self-Hosting** – Powered by an embedded SQLite database, keeping your financial tracking private with zero external database setup.

Hornbill is fully free and open-source (AGPL-v3), supporting multi-currency tracking, daily reminder notifications, and CLI-based JSON account import/export.



## 📸 Screenshots

[<img alt="Hornbill Dashboard" src=".github/assets/ss_hornbill_dashboard.png" height="250px">](.github/assets/ss_hornbill_dashboard.png)
[<img alt="Hornbill Bills" src=".github/assets/ss_hornbill_bills.png" height="250px">](.github/assets/ss_hornbill_bills.png)

## 🚀 Deployment

The recommended way to deploy Hornbill is using **Docker Compose**. For detailed instructions, see the consolidated [Installation Guide](docs/user/install.md).

### Quick Start Previews

**Docker Compose (Recommended):**
```bash
# Start Hornbill using Docker Compose
docker compose up -d
```

**Docker Run:**
```bash
# Run Hornbill as a single container
docker run -d -p 3000:3000 -p 4000:4000 -v ./data:/app/data --name hornbill ghcr.io/tubruk/hornbill:latest
```

### Running from Source

To build and run Hornbill from the local source code using Docker:

```bash
# Build the image locally using the latest tag
docker build -t ghcr.io/tubruk/hornbill:latest .

# Run with Docker Compose
docker compose up -d
```

## 💻 CLI & Agent Integration

### 1. CLI Installation
Install the Hornbill CLI client ([packages/cli](packages/cli)) using Homebrew:
```bash
brew install tubruk/tap/hornbill-cli
```
Or build from source:
```bash
bun --filter @hornbill/cli build
```

Once installed, you can log in and test connection status by running:
```bash
# Authenticate with your Hornbill server
hornbill login

# Verify connection and authentication status
hornbill status
```

### 2. Agent Skill Installation
To add the Hornbill capability to your AI coding agents, install the [hornbill skill](skills/hornbill/SKILL.md) using the CLI:
```bash
hornbill skill install
```
This enables agents to interactively track bills, list payments, or settle outstanding bill cycles.



## ⚙️ Configuration (Environment Variables)

| Variable | Description | Default |
|----------|-------------|---------|
| `PORT` | Port for the web UI and API. | `3000` |
| `TRAILBASE_URL` | URL of the embedded SQLite server. | `http://localhost:4000` |
| `TRAILBASE_DATA_DIR` | Path to Trailbase data directory. | `./data/hornbill` |
| `REGISTRATION_ENABLED` | Show sign‑up page (`true`) or hide it (`false`). | `false` |
| `SYNC_INTERVAL_MINUTES` | How often the background job generates payments (minutes). | `1440` |
| `LOG_LEVEL` | Level of logging (`debug`, `info`, `warn`, `error`). | `info` |

## 🔁 Recurrence Models

When creating a bill you can select one of the following recurrence options:

- **One‑time** – a single invoice.
- **Monthly** – billed on a specific day each month (the date is clamped to the last valid day if the month is shorter).
- **Yearly** – billed on a specific month and day once a year (handles leap‑year dates gracefully).
- **Custom Interval** – repeat every **N** days, weeks, or months. You can choose the anchoring strategy:
  - **From Due Date** – the next due date is calculated from the previous due date plus the interval.
  - **From Paid Date** – the next due date is calculated from the actual payment date (`paid_at`) plus the interval, so the schedule shifts based on when you pay.

A background service automatically generates the upcoming payment entries based on these recurrence settings.

## 🎯 Project Vision & Goals

### Core Principles
- **🛡️ Privacy & Simplicity First** – We focus strictly on tracking recurring bills and payment history. Core features must remain lightweight and private.
- **🔌 Extensible Architecture** – Instead of bloating the core app with integrations, we expose a clean REST API so you can connect your own tools, scripts, and agents.
- **🐋 Single-Process Self-Hosting** – Deployment must remain dead-simple. We avoid introducing heavy infrastructure or external database dependencies, keeping Hornbill easy to run in a single container.


### Planned Features
- **Webhook Dispatcher** – Send automated webhook payloads when bills are due or paid.
- **AI agent integration** – Integrations via CLI scripts and agent skills.
- **OAuth login** – Secure authentication options beyond simple password login.
- **Account sharing** – Share accounts and bills with family members or other users.
- **Telegram bot companion** – Interactive bot companion to check due dates and log payments.




### Non-Goals
- **Full Expense & Budget Tracking** – It is not a complete personal finance manager (like YNAB or Firefly III) for tracking daily transactions, envelope budgets, or account balances.
- **Automatic Bank Syncing** – Tracking is entirely manual; there are no bank integrations to automatically pull transaction history.
- **Bill Payment Processing** – Hornbill does not initiate or process actual monetary transactions to pay your bills.

However, since Hornbill provides a comprehensive REST API, you are welcome to build custom integrations (e.g., bank syncing or payment automation) on top of it.



## 🤝 Getting Help

- **Documentation** – see the [docs/user/](docs/user/) folder for user guides, or [docs/developer/](docs/developer/) for developer docs.
- **Development Setup** – see the [Development Guide](docs/developer/development.md) to start your local dev server.
- **API Reference** – interactive Scalar API documentation is served at `/docs` (or view raw spec at `/api/v1/openapi.json`).
- **Issues** – open a GitHub issue for bugs or feature requests.
- **Contributing** – feel free to submit pull requests; follow the guidelines in `CONTRIBUTING.md`.

## 🤖 Co-Development

This project is co-developed with **Gemini/Antigravity**, an agentic AI coding assistant. Features, test suites, and documentation are designed in collaborative pair-programming sessions.

## 📄 License

Hornbill is licensed under the **GNU Affero General Public License v3** – see the [LICENSE](LICENSE) file.


