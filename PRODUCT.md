# Finance MCP

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A ledger owner tracks personal spending in INR. The owner can record purchases in the browser or through a connected agent.

## Purpose

Open on monthly spending. Keep Add expense visible throughout the signed-in dashboard. Owners can check their budget, correct expenses and manage payment methods.

## Constraints

The hosted app uses Clerk and one PostgreSQL ledger per linked account. Agents use separate keys. The local SQLite ledger stays separate. See [the UI plan](docs/UI_PLAN.md).
