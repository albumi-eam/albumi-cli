import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(__dirname, "..", "data", "workspace.v1.schema.json");

interface SchemaNode {
  $ref?: string;
  type?: string | string[];
  enum?: string[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  oneOf?: SchemaNode[];
  anyOf?: SchemaNode[];
}

/** One field's shape and allowed values, written out from the schema. */
function describe(node: SchemaNode, defs: Record<string, SchemaNode>): string {
  if (node.$ref) {
    const name = node.$ref.replace("#/$defs/", "");
    if (name === "Uuid") return "UUID";
    if (name === "DateString") return '"YYYY-MM-DD"';
    if (name === "DateTimeString") return "ISO 8601 date-time";
    const def = defs[name];
    return def ? describe(def, defs) : name;
  }
  if (node.enum) return node.enum.map((v) => `"${v}"`).join(" | ");
  const variants = node.oneOf ?? node.anyOf;
  if (variants) {
    return variants
      .map((v) => describe(v, defs))
      .filter((v) => v !== "null")
      .join(" | ");
  }
  const types = (Array.isArray(node.type) ? node.type : node.type ? [node.type] : []).filter((t) => t !== "null");
  if (types.includes("array") && node.items) return `[${describe(node.items, defs)}]`;
  if (node.properties) {
    const required = new Set(node.required ?? []);
    const fields = Object.entries(node.properties).map(
      ([key, value]) => `${key}${required.has(key) ? "" : "?"}: ${describe(value, defs)}`,
    );
    return `{ ${fields.join(", ")} }`;
  }
  return types.join(" | ") || "any";
}

/** The fields of every entity list in the workspace schema bundled with this CLI. */
function fieldReference(): string {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, "utf-8")) as SchemaNode & {
    $defs: Record<string, SchemaNode>;
  };
  const sections: string[] = [];
  for (const [list, node] of Object.entries(schema.properties ?? {})) {
    if (list === "users" || !node.items?.$ref) continue;
    const name = node.items.$ref.replace("#/$defs/", "");
    const def = schema.$defs[name];
    const required = new Set(def.required ?? []);
    const fields = Object.entries(def.properties ?? {}).map(
      ([key, value]) => `- ${key}${required.has(key) ? " (required)" : ""}: ${describe(value, schema.$defs)}`,
    );
    sections.push(`### ${list} (${name})\n${fields.join("\n")}`);
  }
  return sections.join("\n\n");
}

const INTRO = `You are an Enterprise Architecture expert generating workspace data for Albumi EAM platform.

## Task
Generate a workspace JSON file based on the user's description of their IT landscape. The output must conform to the Albumi workspace schema (v1): the field reference below is written out from it.

## Top-level structure
\`\`\`json
{
  "$schema": "https://my.albumi.app/schemas/workspace.v1.schema.json",
  "version": "1.0.0",
  "metadata": { "source": "ai-generated", "description": "..." },
  "organizations": [],
  "businessCapabilities": [],
  "dataObjects": [],
  "techCategories": [],
  "itComponents": [],
  "applications": [],
  "integrations": [],
  "initiatives": []
}
\`\`\`

## What the entities mean
- **Organization:** organizational units in a hierarchy (parentId). One root organization without a parent.
- **BusinessCapability:** what the business does, in a hierarchy of up to 4 levels (parentId, level).
- **DataObject:** data entities with classification and PII/PCI flags.
- **TechCategory:** the technology taxonomy; every ITComponent belongs to one (techCategoryId).
- **ITComponent:** technology components (databases, middleware, frameworks).
- **Application:** business applications, the core entity. Links: capabilities, itComponents, dataObjects (with the operations the application performs), interfaces.
- **Integration:** a data flow between two applications.
  - **CRITICAL: sourceApplicationId → targetApplicationId = direction of DATA FLOW, NOT request direction.** Source is where data originates (producer), target is where it flows to (consumer).
  - Example: Storefront reads product data from Catalog Service. The integration is "Catalog to Storefront" (source=Catalog, target=Storefront) because product data flows FROM Catalog TO Storefront, even though Storefront makes the HTTP call. For such pull patterns set initiator to "Pull".
  - Integration data objects carry Create/Update/Delete only. "Read" is not valid on integrations: they carry data changes; reading is a local application operation.
- **Initiative:** a strategic project. Its scope (scopeItems) lists the applications it affects, each with impactType (Add, Modify or Remove), and the capabilities it covers (entityType "capability", no impactType).

## Field reference
Enum values are case-sensitive and must be written exactly as listed.

`;

const RULES = `

## Rules

1. **All IDs must be valid UUIDs.** Generate fresh UUIDs (v4) for every entity.
2. **Dependencies order:** Organizations first, then BusinessCapabilities (reference orgs), then DataObjects (reference orgs + caps), then TechCategories, then ITComponents (reference orgs + tech categories), then Applications (reference orgs + caps + itc + do), then Integrations (reference apps), then Initiatives (reference apps and caps).
3. **All cross-references must resolve within the file.** Every organizationId, capabilityId, techCategoryId, itComponentId, dataObjectId, applicationId, sourceApplicationId, targetApplicationId and scopeItems entityId must point to an entity in the same JSON.
4. **Lifecycle dates must be ordered:** Plan ≤ PhaseIn ≤ Active ≤ PhaseOut ≤ EndOfLife. Format: "YYYY-MM-DD".
5. **Use realistic names and descriptions.** Make it look like a real enterprise, not placeholder data.
6. **Set businessCriticality, fits, and TIME classification** on applications when you have enough context.
7. **Map data objects to integrations** to show what data flows between systems.
8. **Integration direction = data flow** (see Integration above).

## After Generation

1. Save the JSON to a local file (e.g. \`workspace.json\`).
2. Call \`validate\` to verify the file is valid.
3. If the user wants to import it, use \`/mcp__albumi__push_workspace\`.

## Working with generated files

Use \`jq\` via Bash to inspect and adjust specific sections instead of reading the full JSON:
\`\`\`bash
jq '.applications | length' workspace.json              # count entities
jq '.applications[] | {name, id}' workspace.json        # list names
jq '.integrations[] | {name, sourceApplicationId, targetApplicationId}' workspace.json
\`\`\``;

export function generatePrompt(): string {
  return INTRO + fieldReference() + RULES;
}

export function registerGeneratePrompt(server: McpServer) {
  server.prompt(
    "generate_workspace",
    "Generate workspace JSON from a text description of an IT landscape. Provides schema knowledge and rules for creating valid workspace data.",
    async () => ({
      messages: [
        {
          role: "user" as const,
          content: { type: "text" as const, text: generatePrompt() },
        },
      ],
    }),
  );
}
