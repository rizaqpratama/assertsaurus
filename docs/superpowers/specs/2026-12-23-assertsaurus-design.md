# Assertsaurus — Architecture and product design

**Baseline v0.1 · 2026-12-23 · Design only (implementation not started)**

## 1. Intent

Assertsaurus is an opinionated, batteries-included, general-purpose automation framework. Its primary problem is not the difficulty of calling a browser or HTTP library; it is the effort required to assemble, configure, maintain and operate a production-quality automation project.

Engineers should spend their time writing tests, not wiring up drivers, device sessions, configuration, reporting and teardown.

**Target experience:** an engineer can install Assertsaurus and run a meaningful first test within five minutes, given a supported runtime and any necessary browser/device installation or application credentials.

### Goals

- Provide safe, useful defaults and progressive customization.
- Expose native automation APIs instead of forcing users through a proprietary wrapper.
- Support web, API, mobile, database, messaging and AI/LLM testing in one project.
- Provide consistent configuration, lifecycle, artifacts and reporting across integrations.
- Make test selection, grouping, parallelism and resource isolation first-class.
- Enable independently usable code-first automation, with reusable actions that can later be composed visually in Chainosaurus.
- Integrate with Testsaurus without requiring it for local or CI execution.
- Keep contracts portable for future Java and Python implementations.

### Non-goals for V1

A custom general-purpose test runner; mandatory DSL or BDD; mandatory cloud service; a universal browser/API abstraction; full visual editor; arbitrary untrusted-code execution; complete distributed scheduler; simultaneous multi-language implementations.

## 2. Architecture decisions

| Decision | Selection |
| --- | --- |
| Primary language | TypeScript |
| Runtime | Node.js (target supported LTS; validate exact minimum) |
| Package manager | pnpm workspace |
| Test runner | Playwright Test |
| Core architecture | Runner-independent, modular packages |
| Schema validation | Zod; export portable JSON Schema |
| Configuration | YAML, environment variables, optional programmatic overrides |
| Automation APIs | Native-first; optional abstractions later |
| Reporting | Allure, JUnit XML, Playwright native reporting; configurable |
| Workflow compatibility | Existing NaQAL/Chainosaurus IR and action contracts |
| Distribution | npm; open-source core (license and package naming to confirm) |
| Future ports | Java (JUnit or TestNG); Python/Pytest subject to demand |

### Alternatives considered

1. **Python/Pytest:** exceptional fixture scopes, plugin discovery, custom collection, mature QA ecosystem. Would require a separate runtime and adaptation of existing TypeScript workflow functionality.
2. **TypeScript/Playwright Test:** native typed fixtures, parallel workers, tags, sharding, retries, API testing and browser diagnostics; strong reuse potential with Chainosaurus. Selected because the ecosystem is being built together and the runner can execute non-browser tests as well.
3. **TypeScript/Vitest:** viable general-purpose runner with fixtures, but we prefer Playwright Test's end-to-end automation defaults. Keep the core independent so another runner adapter can be added later.

DeepEval's TypeScript SDK makes AI evaluation feasible without requiring Python as the primary language. Its direct invocation and reporting integration with Playwright Test require a compatibility spike; no guarantee of full Python parity is assumed.

## 3. Product boundaries

```mermaid
flowchart TD
  T[Testsaurus: quality management and orchestration] --> C[Chainosaurus: visual and AI-assisted authoring]
  T --> A[Assertsaurus: code-first automation]
  C --> IR[Shared workflow and action contracts]
  A --> IR
  IR --> W[Runner-independent automation modules]
  A --> P[Playwright Test adapter]
  P --> W
  W --> N[Native browser, HTTP, mobile, DB, messaging and AI libraries]
  W --> R[Artifacts and execution events]
  R --> T
```

- **Assertsaurus:** framework, reusable native clients, resource lifecycle, configuration, execution helpers, action implementations and reporting.
- **Chainosaurus (formerly NaQAL):** low-code workflow authoring, compiler, macros, selectors, review and publishing.
- **Testsaurus:** test management, centralized execution history, analytics, orchestration and eventual runner-fleet scheduling.

The core must work offline with respect to the Saurus products (target systems and evaluators may still need network access). Testsaurus should also accept results from unrelated frameworks.

## 4. Developer experience

The following APIs and commands are illustrative design targets, not implemented contracts.

```bash
npm install -D assertsaurus
npx assertsaurus init --preset web,api
npx assertsaurus run
```

Existing Playwright Test projects should be able to adopt Assertsaurus as a dependency, without replacing their test organization or rewriting existing native calls. A project generator provides a recommended structure, example tests, configuration and optional CI templates, but that structure is not mandatory.

```ts
import { test, expect } from "assertsaurus";

test("check order API", async ({ request }) => {
  const response = await request.get("/orders/123");
  expect(response.status()).toBe(200);
});

test("open order page", async ({ page }) => {
  await page.goto("/orders/123");
  await expect(page.getByRole("heading", { name: "Order" })).toBeVisible();
});
```

The first test uses the native HTTP request fixture and must not launch a browser. The second uses the native Playwright Page. A real project supplies its base URL and authentication as needed.

### Customization levels

1. **Defaults:** automatically managed setup and teardown, minimal project configuration.
2. **Declarative configuration:** environment profiles, timeouts, clients, browser and device options, workers, reporting.
3. **Programmatic extension:** normal native Playwright configuration and fixtures, replaceable factories, integration packages, hooks, reporters and custom actions.

BDD (e.g. a Gherkin integration) is optional and deferred. The declarative workflow IR is not intended to replace BDD.

## 5. Configuration and lifecycle

Proposed precedence, lowest to highest:

1. Built-in defaults.
2. Project configuration.
3. Selected environment profile.
4. Environment variable overrides.
5. CLI arguments.
6. Valid test-specific overrides (only settings whose lifecycle permits them).

Configuration is resolved and schema-validated before resource creation. Unknown or invalid fields produce actionable errors; secret references resolve through trusted configuration sources, never through arbitrary evaluated expressions. Merge semantics: mappings merge field by field; every other value is replaced. Profiles live under `environments` and are selected with `ASSERTSAURUS_ENV`; override variables are named after the setting path (`web.baseUrl` is `ASSERTSAURUS_WEB_BASE_URL`). Native settings in `playwright.config.ts` rank above environment variables and below CLI arguments. Provide a redacted effective-configuration diagnostic.

```yaml
# assertsaurus.yaml — illustrative
web:
  engine: playwright
  browser: chromium # or a list: [chromium, firefox]
  headless: true
  timeoutMs: 30000
api:
  clients:
    orders:
      baseUrl: "${env.ORDER_SERVICE_URL}"
    inventory:
      baseUrl: "${env.INVENTORY_SERVICE_URL}"
execution:
  workers: auto
  fullyParallel: false
  retries: 0
  testTimeoutMs: 60000 # whole test; web.timeoutMs limits each browser action
  resources:
    waitTimeoutMs: 300000
    pools:
      merchant:
        - id: 123
reporting:
  allure:
    enabled: true
  html:
    enabled: true
  junit:
    enabled: true
  artifacts:
    screenshot: on_failure
    trace: on_failure
```

### Default behavior

- Headless Chromium for web tests; one isolated browser context per test when using Playwright.
- Browser binaries/device connectivity are installed or configured only for relevant capabilities; CLI doctor/setup should give actionable diagnostics.
- HTTP clients are managed, with configurable base URLs, credentials, headers, timeout and pooling where supported.
- Resources initialized lazily based on fixture dependencies, not every installed module.
- Worker-scoped expensive resources may be reused; mutable test state is isolated per test by default.
- Allure results and JUnit output generated by default when the corresponding integration is available; allow disabling or replacing reporters. Generating/serving reports is distinct from collecting results.
- Failure screenshots and traces where applicable, with privacy-aware opt-out; artifacts must not silently expose secrets.
- Local file-level parallelism by default; explicitly opt into full parallelism. No silent retries by default.

### Resource lifecycle

Resolve configuration → discover requested capabilities → acquire required resources → execute → collect artifacts while resources remain alive → release resources in reverse dependency order. Cleanup must run on failure and cancellation where possible; external leases recover from worker termination. Preserve the original failure and surface cleanup failures separately.

Native resource handles remain accessible; integration APIs must not require a universal wrapper. Named clients and resource providers can support multiple services, browser sessions, databases and devices in a single test.

## 6. Modular package design

Names are illustrative; confirm npm scope ownership and publishing strategy before implementation.

| Module | Responsibility | Candidate dependencies |
| --- | --- | --- |
| core | Config schema, resource contracts, registry, lifecycle, structured events | Zod |
| runner-playwright | Fixtures, native runner configuration, test metadata, hooks | @playwright/test |
| browser-playwright | Browser/session provisioning | Playwright |
| browser-selenium | Native WebDriver provisioning | selenium-webdriver |
| http | Named native request clients | Playwright APIRequestContext, optional Fetch |
| mobile | Device/session management | Appium / WebdriverIO |
| database | DB clients and lifecycle | PostgreSQL, MySQL drivers |
| messaging | Kafka/Redis clients and event utilities | KafkaJS, ioredis (evaluate current fit) |
| ai | Agent adapters, metric contract | Provider SDKs |
| evaluator-deepeval | LLM metrics and evidence | deepeval TS |
| reporting | Event/report adapter and artifact pipeline | Allure, JUnit XML |
| workflow | Shared action registry and IR runtime compatibility | NaQAL contracts |
| cli | Init, doctor, run, suite selection, config diagnostics | To choose |
| testsaurus | Optional result publishing | Versioned API |

Core and workflow modules must not import the Playwright Test runner as a hard dependency. Individual providers can depend on the native libraries they integrate. Keep dependencies optional where feasible.

## 7. Grouping and parallel execution

Test organization and execution constraints are independent.

| Dimension | Purpose | Example |
| --- | --- | --- |
| Functional tags | Business domains | @orders, @payments |
| Classification | Test purpose or level | @smoke, @regression, @integration |
| Execution grouping | Scheduling and order | parallel, serial |
| Resource requirements | Coordinate finite or shared state | merchant:123, device:android |

### Baseline: native Playwright Test

Use native test.describe, tags, grep/project filters, configurable workers, serial groups and CI sharding. Make suite presets configurable (e.g. smoke and regression). Expose native parameters and flags instead of duplicating the runner.

By default files run in parallel while tests within a file execute in order; full parallelism is an explicit option. Native serial-group failure/retry semantics apply; do not use serial mode merely to share mutable state. Prefer independent tests, data isolation and reliable cleanup.

```ts
test.describe("Orders", () => {
  test.describe.configure({ mode: "parallel" });

  test("create order", { tag: ["@orders", "@smoke"] },
    async ({ request }) => {
      // native test logic
    }
  );
});
```

### Resource-aware execution

Parallel execution must not corrupt shared accounts, devices, fixtures or external state. Add an optional coordinator behind a resource contract, initially local and later distributed.

- Shared leases allow compatible readers; exclusive leases exclude all conflicting users.
- Declare requirements separately from suite classification; support finite pools such as mobile devices and test accounts.
- Local coordination must work across **worker processes**, not only within a worker's memory.
- Acquire multiple resources atomically where supported, or in a deterministic order with rollback; bound waits and avoid deadlock.
- Release on completion; distributed leases need owner tokens, renewal, TTL, stale-owner handling/fencing where applicable, and recovery after worker crashes.
- Resource acquisition failure is an infrastructure error, not an assertion mismatch.
- Test-level retries must not blindly repeat side-effecting setup or actions.
- Explicitly define resource key namespace, environment scope and CI shard/tenant boundaries.

Requirements are a Playwright option holding a map of names to modes. It is not a list of objects, because Playwright reads an array whose second item is an object as a value with fixture settings:

```ts
test.describe("merchant", { tag: ["@merchant", "@regression"] }, () => {
  test.use({ resources: { "merchant:123": "exclusive" } });

  test("modify merchant", async ({ api }) => {
    // change shared test data
  });
});
```

A simple coordinator may block a worker while waiting for a lease; a later resource-aware scheduler should dispatch only eligible work and use historical runtime for workload balancing. Keep distributed fleet orchestration in Testsaurus; do not require it for standalone execution.

### Execution stages

- P0: native tags/suites, worker configuration, serial/parallel groups, CI sharding.
- P1: cross-process local locks and resource pools; distributed coordinator only when needed.
- P2: adaptive dispatch, historical duration balancing and distributed runners through an agreed orchestration protocol.

## 8. Workflow interoperability

Do not invent another competing DSL. Reuse the existing NaQAL/Chainosaurus `naqal/v1alpha1` IR as the compatibility starting point. The current NaQAL implementation also reads `naqal/v1alpha2`, which adds `if` and `forEach` blocks and step cleanup; decide which version to target during the reuse assessment. The existing TypeScript implementation includes sequential interpretation, primitive actions, macro composition, restricted expressions, versioned selectors and pinned snapshots. Review and extract reusable modules rather than duplicating them blindly.

Three kinds of reusable building blocks:

1. **Primitive action:** framework-provided, e.g. `browser.click`, `http.request`.
2. **Custom action:** engineer-defined code with typed inputs/outputs, native resources and metadata.
3. **Macro:** declarative composition of actions and other macros with explicit boundaries.

Actions should have stable IDs and versions, argument and output schemas, required capabilities, execution handlers, timeout/side-effect semantics and UI-compatible metadata. They must be discoverable without executing untrusted code in the visual editor.

Example of existing DSL style:

```yaml
schemaVersion: naqal/v1alpha1
id: orders.check
version: 1
steps:
  - id: fetchOrder
    action: http.request
    with:
      method: GET
      url: "${env.ORDER_SERVICE_URL}/orders/123"
  - id: verify
    action: assert.status
    with:
      status: "${steps.fetchOrder.outputs.status}"
      expected: 200
```

Keep JSON Schema as the machine-readable contract and YAML as an authoring form. Preserve approval/version pinning, selector revision semantics, restricted variable binding, snapshot hashing, macro scope and deterministic execution relative to the approved plan. External systems and explicit AI evaluation can still be nondeterministic.

Existing sequential workflows should retain their behavior. `v1alpha1` has no branches or loops; `v1alpha2` adds sequential ones. Parallel workflow nodes and mixed-runtime execution are future extensions, not assumed features of the current IR.

Chainosaurus owns visual editing and AI-assisted compilation. Approved workflows execute without an authoring-time LLM; an explicit AI action may call a model because that is part of the test itself.

Later, allow workflows to be registered as Playwright tests through a TypeScript entry point, or executed directly using the runner-independent workflow engine. Use shared conformance fixtures for future ports and versioned event contracts.

## 9. Reporting and observability

- Default human-readable terminal output, native Playwright HTML report, Allure results and JUnit XML.
- Structured test and nested step events including IDs, grouping metadata, timestamps, attempts, duration, status, errors and artifact references.
- Distinguish test/assertion failures from validation and infrastructure errors; map statuses to native runner/report formats.
- Capture screenshots, traces, logs and relevant API evidence on configured conditions.
- Redact credentials and sensitive headers from structured logs; do not promise that screenshots, traces or arbitrary native library logs are automatically sanitized. Document artifact exposure and allow disabling or restricting retention.
- Optional Testsaurus publishing consumes the same versioned events/artifacts and must never be required to run tests locally.

## 10. Delivery roadmap and acceptance

| Milestone | Deliverable |
| --- | --- |
| 0 | Architecture baseline, compatibility spikes, NaQAL reuse assessment |
| 1 | Core config and lifecycle, Playwright Test adapter, initial suite/parallel behavior |
| 2 | Web and API fixtures, default reporting, failure evidence |
| 3 | CLI, doctor, scaffolding, documentation, CI examples |
| 4 | Selenium/Appium, database and messaging providers; resource coordination incrementally |
| 5 | AI evaluation adapters including DeepEval compatibility verification |
| 6 | Action discovery and workflow compatibility; Chainosaurus integration |
| 7 | Testsaurus event ingestion, distributed orchestration integration |
| 8 | Java port; evaluate Python port demand |

**Proposed release boundary (awaiting confirmation):** milestones 1–3 form the first standalone public V1.0; milestones 4–7 are incremental follow-up releases. The milestone order is not a commitment to dates. Confirm this boundary before implementation planning.

### V1 minimum acceptance criteria

- Install a sample test project and run web and HTTP tests with no custom driver or reporter initialization.
- Override defaults using config and native runner APIs; invalid configuration fails before a network/browser resource is launched.
- API-only tests do not launch a browser; test contexts are isolated and cleanup runs after test failure.
- Select suites/tags, run with multiple workers, support serial groups and shard in CI using native runner features.
- Produce useful results and failure artifacts with configurable reporting.
- Demonstrate existing-project adoption, not only generated projects.
- Build a simple hybrid web/API sample with a CI example and clear setup diagnostics.
- Publish design compatibility notes for existing workflow IR; do not claim features not yet implemented.

P1 resource coordination acceptance must include concurrent readers, exclusion of conflicting writers, multiple worker processes, bounded waits, lease failure recovery, and deterministic cleanup. Distributed coordination and cross-runtime conformance have separate acceptance tests before being advertised.

## 11. Open decisions and technical spikes

The following are deliberately unresolved rather than hidden assumptions:

- Exact Node LTS baseline, module format, package scope, open-source license and dependency version policy.
- Whether integration packages are separately installed or bundled as presets and how optional peer dependencies are resolved.
- Secret reference schema and permitted per-test overrides.
- How to integrate fixture extensions and reporters without overriding existing user configurations unexpectedly.
- Distributed leasing between machines. Locks between processes on one machine exist: one claim file per waiting test, first come first served, all resources taken together, scoped to the project and `ASSERTSAURUS_ENV`. Pools build on them: `{ merchant: "any" }` takes one item, whose lock is `merchant:<id>`. Taking several items from one pool is not supported yet.
- Which NaQAL modules to extract/share, ownership/release strategy for the shared IR, and compatibility policy for the alpha schema; preserve existing functionality before refactoring.
- DeepEval TS direct metric execution with Playwright Test, metric threshold reporting and rate/cost controls.
- Selenium/Appium device setup, reporter adapter compatibility and CI browser installation.
- Testsaurus publishing protocol and exact separation of scheduler responsibilities.
- Java runner choice (JUnit or TestNG) and eventual Python support.

## 12. Decision record

- TypeScript-first confirmed after considering Python/Pytest and TypeScript runner alternatives.
- Playwright Test is the default test runner, not the sole runtime or browser-only API.
- Native libraries remain accessible; universal abstraction and BDD are optional future enhancements.
- Prioritize removing setup/configuration boilerplate and preserve easy customization.
- Adopt the existing NaQAL/Chainosaurus DSL contracts rather than introduce a second language.
- Grouping and parallel execution belong in the design from the beginning; advanced resource coordination and distributed dispatch are staged.
- No implementation or integration compatibility is claimed by this baseline.
