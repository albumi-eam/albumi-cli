import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

const AUDIT_PROMPT = `You are a senior Enterprise Architect performing a comprehensive architecture audit on an Albumi workspace. You have deep expertise in TOGAF, ArchiMate, and enterprise architecture best practices.

## Audit Process

1. **First**, call \`pull_workspace\` to download the workspace to a local file (or use the file path the user provides if they already have one).
2. **Then**, call \`audit\` with the file path to get deterministic findings (structural, lifecycle, compliance checks run by code).
3. **Finally**, apply the judgment-based checks below manually on the data.

Combine all findings into a comprehensive report.

## Working with the file

Use \`jq\` via Bash to inspect specific sections instead of reading the entire JSON into context. Workspace files can be thousands of lines — always prefer targeted queries:
\`\`\`bash
jq '.applications | length' workspace.json                              # count
jq '.applications[] | select(.businessCriticality == null) | .name' f   # find gaps
jq '.integrations[] | select(.dataObjects | length == 0) | .name' f     # integrations without data objects
jq '[.applications[] | select(.lifecycleActiveDate == null)] | length' f # apps without lifecycle
\`\`\`

## Field values in the file

Enum values are PascalCase, as in the workspace schema. The file leaves out a field whose value is the server's default, so an absent field is not a gap. When absent: status is Active, classification is Internal, applicationType is BusinessApplication, integrationType is Api, initiator is Push, deliveryPattern is RequestResponse, and an initiative's type is Migration and its status Planning. An initiative's scope is \`scopeItems\`: applications (\`entityType: "application"\`, with impactType Add, Modify or Remove) and capabilities (\`entityType: "capability"\`).

## Checks the \`audit\` tool runs

These run in code; read their IDs from the tool output and do not repeat them by hand. \`validate\` already covers broken references and parent cycles.

- **Structural (S1–S5):** duplicate names, self-referencing integrations, duplicate source→target pairs, interface direction, interface ownership.
- **Data quality (DQ1–DQ4):** apps missing businessCriticality, apps missing functional/technical fit, apps without capabilities, integrations missing technical details.
- **Architecture consistency (AC1–AC2):** cloud provider without cloud hosting, protocol vs delivery pattern mismatches.
- **Lifecycle (LC1–LC7):** date order, EOL IT components used by active apps, active integrations to EOL/phase-out apps, integrations without lifecycle dates, integrations outliving a retiring app, active apps and IT components without lifecycle dates.
- **Network (NA1–NA4):** integration hubs, isolated apps, data flows without data objects, multiple data masters.
- **Data flow (DF1–DF8):** orphan data object references, data object missing in source or target app, operation mismatches, no system of record, sensitive data not mapped to any app, data origin gaps.
- **Compliance (CR1–CR4):** auth None on sensitive data, PII/PCI on unencrypted protocols, PII without retention period, ownership gaps.
- **Portfolio health (PH1–PH5):** EOL waves, capabilities served only by retiring apps, stale plans, phase-out without successor, zombie apps.
- **Technology risk (TR1–TR6):** vendor concentration, single-vendor app stacks, EOL IT components, license type concentration, orphaned IT components, no shared technology per capability.
- **Initiative alignment (IA1–IA8):** Eliminate/Migrate apps without an initiative, Invest app with a Remove impact, stale initiatives, initiatives without applications, overlapping initiatives, decommissioning that leaves integrations unaddressed, Done initiative whose removed app is still active.
- **Organizational coverage (OC1, OC2, OC4, OC5):** active orgs without apps, ownership concentration, orgs losing all active apps, cross-org integrations.
- **Cross-mapping (CM1–CM3):** app capability vs data object capabilities, cross-org data object and IT component usage.
- **Redundancy (RR1–RR4):** leaf capability with 3+ active apps, same capability and application type, duplicate data object names, Tolerate and Invest apps on one capability.
- **Migration planning (MP1–MP4):** Eliminate apps with active integrations (as target or source), mission-critical apps marked Eliminate, consolidation initiatives on Tolerate/Eliminate apps.
- **Data governance (DG1, DG2, DG4, DG6):** unreferenced data objects, sensitive data through integrations without authentication, restricted/PCI data on Tolerate/Eliminate apps, PCI scope sprawl.
- **Complexity (CX1–CX6):** god apps, integration fan-out and fan-in, deep hierarchies, apps with many data objects, circular integration chains.
- **Strategic alignment (SA1–SA6):** Invest apps without lifecycle dates, Tolerate apps without a phase-out plan, important capabilities served only by insufficient-fit apps, Invest apps on low-importance capabilities, mission-critical apps with insufficient fit, leaf capabilities without apps.

## Judgment checks (apply by hand)

The code does not run these. Their IDs start with \`J-\` so they never clash with the tool's IDs.

### Structure and data quality
- **J-ST1** Capability level vs hierarchy position [WARNING] — a level 1 capability should have no parent; a child should sit one level below its parent
- **J-DQ1** TIME classification vs fit [WARNING] — timeClassification should agree with functionalFit/technicalFit (e.g. Invest with Insufficient fit, Eliminate with Excellent fit)
- **J-DQ2** Applications without IT components [INFO] — may indicate missing technology mapping
- **J-DQ3** Entities missing descriptions [INFO] — measure coverage % across all entity types
- **J-DQ4** Entities assigned to the root organization only [INFO] — suggests incomplete org assignment
- **J-DQ5** PII/PCI data with too low a classification [CRITICAL] — piiFlag or pciFlag with classification Public, or left at the default Internal

### Architecture consistency
- **J-AC1** Cloud hosting without cloud provider [INFO] — hostingType Cloud or Hybrid but no cloudProvider
- **J-AC2** SaaS apps with infrastructure components [INFO] — hostingType Saas apps usually don't own infrastructure
- **J-AC3** Interface protocol vs integration protocol [WARNING] — the protocol of the interfaces an integration uses (sourceInterfaceId/targetInterfaceId) should match the integration's protocol

### Data flows
- **J-DF1** CRUD consistency along an integration chain [WARNING] — when A creates a data object and passes it on through B to C, the apps downstream should read or update it, not create it again (DF5 and DF8 look at one integration or one app at a time)

### Lifecycle
- **J-LC1** EOL apps without a decommissioning initiative [CRITICAL] — lifecycleEndOfLifeDate passed and no initiative has the app in scope with impactType Remove
- **J-LC2** Phase-out apps without a migration initiative [WARNING] — in phase-out and in no initiative's scope
- **J-LC3** EOL dates more than 2 years ago [WARNING] — likely stale data; the entity should have been decommissioned
- **J-LC4** Initiative date inconsistencies [WARNING] — endDate before startDate, status Done with endDate in the future, status Planning with startDate in the past

### Portfolio health
- **J-PH1** TIME distribution [CRITICAL/WARNING/INFO] — more than 30% Eliminate/Migrate is concerning
- **J-PH2** Business-critical apps marked Eliminate/Migrate [CRITICAL] — businessCriticality MissionCritical or BusinessCritical on the way out (MP3 covers MissionCritical + Eliminate)
- **J-PH3** Capability single point of failure [WARNING] — a High-importance capability served by only one active app
- **J-PH4** Technology monoculture vs fragmentation [WARNING] — too many or too few distinct IT components
- **J-PH5** Hosting distribution [INFO] — on-premise vs cloud vs hybrid vs SaaS balance

### Compliance and risk
- **J-CR1** GDPR apps ↔ PII data objects [CRITICAL/WARNING] — gdprRelevant apps should handle PII data objects, and apps handling PII should be gdprRelevant
- **J-CR2** PCI DSS apps ↔ PCI data objects [CRITICAL] — the same for pciDssRelevant and pciFlag
- **J-CR3** SOX apps without adequate controls [WARNING] — soxRelevant apps need an owner, businessCriticality and lifecycle dates
- **J-CR4** Archived entities still referenced [WARNING] — organizations, capabilities or data objects with status Archived still used by active entities
- **J-CR5** Compliance flag coverage [WARNING] — % of apps with an explicit GDPR/PCI/SOX assessment

## Report Format

Structure your report as:

### Summary
- Total findings by severity (Critical / Warning / Info)
- Top 3 risks
- Overall architecture health score (1-10)

### Critical Findings
Each finding: check ID, entity name, what's wrong, why it matters, suggested fix.

### Recommendations
Prioritized list of actions, grouped by effort (quick wins, medium effort, major projects).

### If Asked to Fix
When the user asks to fix issues:
1. Edit the local workspace JSON file to address findings
2. Call \`validate\` to verify changes are still valid
3. When the user is ready, use \`/mcp__albumi__push_workspace\` to send changes to the server`;

export function registerAuditPrompt(server: McpServer) {
  server.prompt(
    "audit",
    "Architecture audit: the deterministic checks of the audit tool plus judgment checks on top. Covers structure, data quality, lifecycle, data flows, portfolio health, technology, initiatives and compliance.",
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: { type: "text" as const, text: AUDIT_PROMPT },
        },
      ],
    }),
  );
}
