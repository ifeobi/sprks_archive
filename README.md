# SPRKS Archive

SPRKS is a multi-entity operations platform for diamond and gemstone trading, jewelry manufacturing, and retail workflows. This is a curated source archive, not the complete SPRKS codebase or a full production export. It presents selected source for authentication, Desk, SPRKS AI, Copilot, and the operational modules they connect to. It includes representative sample data, but not production credentials, environment files, runtime logs, private staff/contact rosters, raw customer conversations, or the private mode-switch activation sequence.

## Operating scale supported

Across multiple years, SPRKS supported operations for more than 200 client accounts. The activity handled through those workflows spanned hundreds of millions of dollars and euros.

The platform tracked diamonds and gemstones as individual stones (“singles”) and grouped parcels, with inventory and shipment workflows covering stock valued at more than US$1 billion over the period.

Its atelier supported a wholesale jewelry manufacturing operation handling more than 50 client orders a day and over 1,000 pieces of jewelry daily, with daily turnover/revenue above €10,000.

These figures describe the operating scale supported by SPRKS across its client environments over time; they are not a claim that the software itself generated that revenue or owned the underlying inventory.

## What the system does

### Authentication and access

- Sign-in and password recovery flows, with server-side request handling.
- Operator identity, access checks, and login throttling.
- User-scoped access to Copilot tools and operational areas.

### Desk: conversations into completed work

Desk brings shared operational conversations and follow-up work into one workspace. The source includes inbox state and UI, contact context, filing and triage paths, conversation handling, drafts, and links from requests to operational work. Integrations cover channels such as email and WhatsApp, with phone and voice workflows connected to the wider workspace.

The Desk source is centered in `src/ui/desk/`, with supporting workflows in `src/logic/desk/`, `src/lib/inbox/`, and `src/lib/supabase/`.

### SPRKS AI and Copilot

Copilot provides text and voice-assisted interaction with operational workflows. Staff can use natural language to ask questions and complete complex tasks through tool-backed actions across areas such as inventory, contacts, documents, inquiries, and atelier work.

The archive includes the Copilot chat UI, AI orchestration, agent context and capabilities, model routing, and supporting API routes. The agent capability modules cover Desk work, data reads and writes, movement and stone workflows, appointments, draft replies, triage, reconciliation, and follow-through.

AI operations controls include per-model/per-task usage visibility, budget and spend guards, failure reporting, and health/latency signals. The design supports subscription-backed token usage with a capped API fallback and gives operators visibility into usage and failures from the control UI.

### Inventory and atelier workflows

- Track individual diamonds and gemstones as well as parcels.
- Record shipment and inventory movement across the operating lifecycle.
- Support wholesale jewelry orders from intake through production and completion.
- Connect Desk requests, Copilot assistance, and operational records so staff can move work forward without losing context.

### Accounting and transaction modes

SPRKS separates accounting and transaction records into protected RED and BLUE modes. Access is governed by operator permissions and mode-aware record handling. The private keystroke activation sequence and its implementation are intentionally omitted from this public archive.

## Code map

| Area | Main source locations |
|---|---|
| Authentication | `src/lib/supabase/LoginScreen.tsx`, `src/app/api/auth/`, `src/lib/auth/` |
| Desk UI and state | `src/ui/desk/InboxArea.tsx`, `src/ui/desk/InboxV2.tsx`, `src/ui/desk/DeskStore.tsx` |
| Copilot UI and chat | `src/ui/desk/CopilotChat.tsx`, `src/logic/ai/copilotChat.ts` |
| AI agent and tools | `src/logic/agent/`, `src/logic/agent/capabilities/` |
| Model routing and controls | `src/lib/ai/`, `src/ui/operations/AiHomeTab.tsx`, `src/ui/operations/AgentControlTab.tsx`, `src/ui/shared/AiHealthStrip.tsx` |
| Desk and operational helpers | `src/logic/desk/`, `src/lib/inbox/`, selected `src/lib/supabase/` modules |

`FEATURE_SOURCE_MANIFEST.txt` lists the curated source files included in this archive. The selection follows the requested feature entry points and their imported source dependencies. The public mode-switch sequence, internal knowledge-base content, tests, internal development notes, and live runtime configuration are excluded. Some data modules and internal components are intentionally omitted. This archive is for reviewing selected implementation and capabilities; it does not contain the full SPRKS system and is not a production-ready deployment checkout.

## Security and data

- Never commit `.env` files, provider keys, access tokens, private keys, or runtime logs.
- Sample data is included; it should be treated as illustrative, not as a production export.
- User/contact rosters and raw customer conversations are not included.
- The RED/BLUE activation sequence remains private.


