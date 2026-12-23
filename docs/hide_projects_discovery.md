# Hide Projects – Discovery (read-only)

Goal being scoped: a *hidden* project and **all data linked to it** must disappear from every API, page, search, report, dashboard figure, ledger and balance, for every user including ADMIN. Only allow-listed owners may optionally show them.

This file is discovery only. No code, DB or setting was changed. No fix is proposed here.

Sources read: `backend/server.py` (every `@api_router` route), `backend/tasks/*`, `backend/notifications/*`, `backend/attendance/*` (no project references), `backend/alembic/versions`, `Frontend/src/**`. Row counts / FK list were taken with a **read-only** session (`default_transaction_read_only=on`) against `aemje_prod_copy` only – never the live DB.

Line numbers refer to `backend/server.py` unless stated.

---

## 0. Quick facts that shape the whole job

| Fact | Detail |
|---|---|
| One central table | `project` (model `Project`, line 622). 13 tables point at it by FK in the DB. |
| Routers | One big `api_router` (prefix `/api`) in `server.py`, plus `tasks` router (`/api/tasks`), `attendance` router, `notifications` router. Only **server.py** and **tasks** touch projects. |
| No per-project permission concept exists | Access is per **module** (`require_module`, `require_any_module`, `PermissionMapping`). Nothing filters rows by project today. |
| Scoping is done route by route | Almost every endpoint does its own `select(...)`. There is no shared query helper / repository layer, so there is no single choke point. |
| No backend export endpoints | There is **no** server-side Excel/CSV/PDF generator. All PDFs/CSVs are made in the browser (`Frontend/src/utils/pdfGenerator.js`, a few inline CSV builders). Only import (`/import/{entity}`) and DB backup are file endpoints. |
| No caching layers | No Redis / `lru_cache` / service worker / React-Query. Frontend keeps data in component state; `localStorage` holds only token, user, page history, UI prefs and notification ids. |
| Free-text "name" copies | Project name is **copied into free text** in profit-share transactions (`"Profit share (x%) from project: <name>"`, line 2240). `Project.client_name` is a text match to `Customer.name`, not an FK. |
| Data size (aemje_prod_copy, today) | project 180, customerpayment 452, vendorpayment 325, projectscope 97, projectadditionalwork 88, projectdiscount 13, looseexpense 1114, stafftransaction 1223, task 0, vendorcontract 0, loosepurchase 0, partnershare 0, customer 5. |
| Staff transactions with a project (prod copy) | **0** today (all 1223 are Bank-note ADVANCE/SALARY/EXPENSE with `project_id` empty). The column and all code paths exist, and `distribute-profit` / partner-advance import / Bank-Cash note modal can fill it. |

---

## 1. Tables / models with a project link

### 1.1 Direct links (FK to `project.id`, confirmed in DB catalog and models)

| # | Table (model) | Column | Null? | Notes |
|---|---|---|---|---|
| 1 | `customerpayment` (`CustomerPayment`) | `project_id` | NOT NULL | client payments / receipts. Also `scope_id` → `projectscope.id` (indirect, see 1.2). |
| 2 | `vendorpayment` (`VendorPayment`) | `project_id` | NOT NULL | agency payments (needs `vendor_id` too). Many payments exist with **no** matching `vendorcontract` row (contracts are optional). |
| 3 | `vendorcontract` (`VendorContract`) | `project_id` | NOT NULL | agency contract amount per project. |
| 4 | `looseexpense` (`LooseExpense`) | `project_id` | NOT NULL | "Loose Agency Expenses". |
| 5 | `loosepurchase` (`LoosePurchase`) | `project_id` | NOT NULL | Purchase tracking; has `image_url`. |
| 6 | `projectscope` (`ProjectScope`) | `project_id` | NOT NULL | scope / bifurcation rows (`amount_mode`: text / add / deduct). |
| 7 | `projectadditionalwork` (`ProjectAdditionalWork`) | `project_id` | NOT NULL | extra / reduced work (negative = reduction). |
| 8 | `projectdiscount` (`ProjectDiscount`) | `project_id` | NOT NULL | discounts. |
| 9 | `partnershare` (`PartnerShare`) | `project_id` | NOT NULL | partner % per project (`staff_id` has no FK). |
| 10 | `stafftransaction` (`StaffTransaction`) | `project_id` | **NULLABLE** | advances/expenses/profit-share. Also used for **Bank Note / Cash Note** rows (`ledger_type` BANK/CASH, `staff_id` may be NULL, `person_name`). A row may or may not have a project. |
| 11 | `task` (`Task`, `tasks/models.py:128`) | `project_id` | NULLABLE | task ↔ project picker. |
| 12 | `partnerprojectshare` | `project_id` | – | **DB-only / legacy**, no model; created by startup raw SQL (line 251). 0 rows. |
| 13 | `vendorprojectcontract` | `project_id` | – | **DB-only / legacy**, no model, FK to project exists in the live-copy DB. 0 rows. |

### 1.2 Indirect links (reach a project through another table)

| Table / model | Path to project | Column(s) |
|---|---|---|
| `customerpayment.scope_id` | → `projectscope.project_id` | `scope_id` (nullable). A payment's project is already direct, but scope-wise "received" is computed by `scope_id`. |
| `partnershare` → `staff` | project + partner | `staff_id` (no FK) – ties a **partner (Staff)** to the project. |
| `stafftransaction` (profit share) | `project_id` + `description` text | The description embeds the project **name** (line 2240). |
| Task children: `taskchecklistitem`, `taskattachment`, `taskactivity`, `taskreminder` | → `task.project_id` | via `task_id`. They carry no project column themselves. |
| `notification` | → `task` (by task code / title) | No project column. Text is `"<code>: <task title>"` (scheduler.py 118/150). A task *title* may contain a project name. |
| `customer` / `inquiry` | **text match only** | `project.client_name` ≈ `customer.name` (not an FK; 1 match in prod copy). `inquiry.project_type` is just a type enum, not a link. |
| Uploaded files (`uploads/…`) | via URL stored on a record | `loosepurchase.image_url`, task attachments (folder `tasks`). No file-to-project table; files are served by uuid path to any logged-in user (`GET /uploads/{path}`). |
| `Project.parent_id` | project → project | exists in the DB (added by startup SQL line 120) but **not in the model**; 0 rows used. Sub-projects would need cascading if ever used. |

### 1.3 Tables with **no** project link (confirmed)

`generalexpense` ("General Expenses"), `serviceexpense` ("Turnkey Common Expenses"), `personalloan`, `loanrepayment`, `personmaster`, `staff` (itself), `vendor`, `customer`, `inquiry`, `user`, `permissionmapping`, attendance tables, `notification`.
These are not project data, but several of them can **mention** a project in free text or be **derived from** a project (see sections 3 and 5).

---

## 2. Backend endpoints that read project-linked data

Legend: **Totals?** = the endpoint itself computes sums / balances / counts that would change when a project is hidden. "Gate" = the route's module check (all routes also need a valid login).

### 2.1 Projects

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| POST `/projects` | `create_project` | new project + shares + scopes | no |
| GET `/projects` | `get_projects` | **all** `Project` rows (base `contract_amount`). Gate: projects, vendor-payments, customer-payments, vendors-menu, staff-menu, partner-menu, reports. **Feeds every project dropdown/filter in the UI.** | no |
| GET `/projects/{id}` | `get_project` | project + `partner_shares`, `scopes`, revised `contract_amount` (via `get_project_with_shares`, line 972) | **yes** (revised contract, scope adjustment, discounts, additional work) |
| PUT `/projects/{id}` | `update_project` | updated project; rewrites `partnershare` and `projectscope` with raw SQL | no |
| DELETE `/projects/{id}` / POST `/projects/bulk-delete` | `delete_project`, `bulk_delete_projects` | message. Raw-SQL cascade (does **not** cover `projectdiscount`, `task`, legacy tables; bulk version also misses scope/contract/loose tables and references a non-existent `generalexpense.project_id`) | no |
| POST `/projects/{id}/distribute-profit` | `distribute_project_profit` | creates `PROFIT_SHARE` staff transactions (name copied into description) | **yes** (project profit) |

### 2.2 Client payments

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/customer-payments` (`?project_id=`) | `get_customer_payments` | all payments (optionally one project). Gate: customer-payments, projects, reports | no (client computes) |
| POST / PUT / DELETE `/customer-payments[/{id}]` | `create/update/delete_customer_payment` | the row; accept a `project_id` / `scope_id` | no |

### 2.3 Billing (additional work, discounts, invoice data)

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/additional-work` (`?project_id=`) | `get_additional_works` | rows | no |
| POST/PUT/DELETE `/additional-work…` | `create/update/delete_additional_work` | row | no |
| GET `/discounts` (`?project_id=`) | `get_discounts` | rows | no |
| POST/PUT/DELETE `/discounts…` | `create/update/delete_discount` | row | no |
| (Billing page also uses) GET `/projects/{id}`, GET `/projects/{id}/ledger`, GET `/customer-payments` | see 2.1 / 2.13 | – | yes (via ledger) |

### 2.4 Agency / vendor

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/vendors`, `/vendors/{id}` | `get_vendors`, `get_vendor` | vendor master only (no project data). A vendor that only ever worked on a hidden project is still listed. | no |
| GET `/vendor-contracts` (`?vendor_id=&project_id=`) | `get_vendor_contracts` | contract rows (project_id, amount) | no |
| POST / PUT / DELETE `/vendor-contracts…` | `create/update/delete_vendor_contract` | row | no |

### 2.5 Agency payments & ledger

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/vendor-payments` (`?project_id=&vendor_id=`) | `get_vendor_payments` | all payments | no (client computes) |
| POST / PUT / DELETE `/vendor-payments…` | `create/update/delete_vendor_payment` | row | no |
| "Agency Ledger" | not a separate endpoint – it is `vendor_summary` inside **GET `/projects/{id}/ledger`** (2.13) | | yes |

### 2.6 Loose expenses

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/loose-expenses` (`?project_id=`) | `get_loose_expenses` | all rows. Gate: vendors-menu | no (client computes) |
| POST / PUT / DELETE `/loose-expenses…` | `create/update/delete_loose_expense` | row | no |

### 2.7 Purchases

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/purchases` (`?project_id=`) | `get_purchases` | rows incl. `image_url` | no |
| POST / PUT / DELETE `/purchases…` | `create/update/delete_purchase` | row | no |

### 2.8 Scopes / bifurcation

No stand-alone endpoint. Scopes are created/rewritten in `create_project` / `update_project`, returned inside:
`GET /projects/{id}` (`scopes`, `scope_adjustment`), `GET /analytics/project/{id}` (`scope_breakdown`), `GET /projects/{id}/ledger` (`scopes`, scope rows in `vendor_summary`), `GET /partner-shares/completed-projects` (revised contract). **Totals: yes** (scope adjustment changes contract value everywhere).

### 2.9 Turnkey / common expenses

| Method + path | Function | Project link? |
|---|---|---|
| GET/POST/PUT/DELETE `/service-expenses…` ("Turnkey Common Expenses") | `*_service_expense` | **none** (company-level) |
| GET/POST/PUT/DELETE `/general-expenses…` | `*_general_expense` | **none** (company-level) |

These tables have no project column, so there is nothing to hide by link; they only matter through free text (section 5) and the dashboard (2.14). Totals are computed client-side.

### 2.10 Staff transactions & ledgers (includes Bank Note / Cash Note)

The **Bank Note** and **Cash Note** pages are `StaffTransactions` with `ledgerType="BANK"` / `"CASH"` (App.js 629–630, ids `staff-advances` / `staff-cash`). They are *not* separate tables – they are `stafftransaction` rows with `ledger_type`.

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/staff-transactions` (`?staff_id=&project_id=&ledger_type=`) | `get_staff_transactions` | **all** transactions (Bank/Cash note page loads this with `ledger_type`, Staff Accounts loads it with no filter) incl. `project_id` and `description` | no (client computes) |
| POST / PUT / DELETE `/staff-transactions…`, POST `/staff-transactions/bulk-delete` | `create/update/delete_staff_transaction`, `bulk_delete_staff_transactions` | row | no |
| GET `/staff/{staff_id}/ledger` (`?ledger_type=`) | `get_staff_ledger` | running balance + `total_advance/expense/settlement/salary/profit_share`, `current_balance` for one staff, **including project-linked rows** | **yes** |
| GET `/ledger/{ledger_type}` (`?person_name=`) | `get_global_ledger` | Bank/Cash note running balance for rows with `staff_id IS NULL` | **yes** |
| GET `/ledger-persons/{ledger_type}` | `get_ledger_persons` | per-person **balance**, computed over **all** transactions of that ledger and person name (any `staff_id`, any project) | **yes** |
| GET `/person-master`, POST, DELETE | `*_person_master` | names only | no |
| GET `/staff`, `/staff/{id}` | `get_staff_list`, `get_staff` | staff master (no totals) | no |

### 2.11 Partners / profit share (staff-menu & partner-menu)

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/partner-shares/completed-projects` | `get_partner_shares_completed_projects` | for each COMPLETED/CANCELLED project: name, client, contract, revised contract, total spent, **net profit**, partner payouts; plus each partner's `total_settled` (sum of **all** SETTLEMENT transactions) | **yes** |
| POST `/partner-shares`, DELETE `/partner-shares/{id}` | `save_partner_share`, `delete_partner_share` | status | no |
| POST `/projects/{id}/distribute-profit` | see 2.1 | | yes |

### 2.12 Per-project analytics

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/analytics/project/{id}` | `get_project_analytics` | contract, additional work, discounts, scope breakdown, received, vendor/staff/loose paid, outstanding, profit, plus **raw loose-expense, additional-work and discount lists** | **yes** |

### 2.13 Project ledger

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/projects/{id}/ledger` | `get_project_ledger` | project name/client, merged ledger (client payments, vendor payments, staff txs, loose expenses, extra work, discounts) with **running balance**, `vendor_summary` (contract/paid/remaining, scope rows), summary totals (`total_received`, `total_spent`, `net_balance`, inflow/outflow). Staff names and vendor names are resolved from the **whole** staff/vendor tables. | **yes** |

### 2.14 Dashboard

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/analytics/dashboard` (`?year=&months=`) | `get_dashboard_analytics` | `total_revenue` (**all** customer payments), `total_vendor_payments` (= all vendor payments + all staff **EXPENSE** txs; labelled project expenses), `total_general_expenses`, `total_profit`, `total_projects`, `active_projects`, inquiry counts/conversion. Financials need the `dashboard` module; project counts are shown to everyone. | **yes** (every figure) |
| Dashboard task cards | GET `/tasks` (`total`) | counts only | yes (task counts, see 2.17) |

Note: staff expenses are summed without a project filter (they include non-project rows), and loose expenses are **not** in the dashboard at all.

### 2.15 Reports & exports

Backend: **none** (no report endpoint). Reports page (`Reports.js`) calls `GET /projects`, `/vendor-payments`, `/customer-payments`, `/analytics/project/{id}` and computes/exports in the browser (see sections 4 and 5).

### 2.16 Global search

| Method + path | Function | Returns | Totals? |
|---|---|---|---|
| GET `/search?q=` | `global_search` (line 3356) | grouped hits. Project-linked hits: **Projects** (name, client, type, status, description, contract amount, matched on all of those), **client payments** (joined to Project: matches on `Project.name/client_name`; shows project name, client, amount), **agency payments** (project name), **staff transactions** (amount, person, description – no project join, but description can contain a name), **loose expenses** (joined to Project; shows project name), plus clients/inquiries by customer name. | no (only counts per group in the UI) |

### 2.17 PDF / Excel generators

Backend: none. See section 4 for the browser-side generators in `pdfGenerator.js`.

### 2.18 Tasks (project picker / links)

| Method + path | Function (tasks/router.py) | What it does with projects |
|---|---|---|
| GET `/api/tasks/projects` | `list_task_projects` (885) | returns `id, name` for **ACTIVE** projects (picker). |
| GET `/api/tasks` (`?project_id=`) | `list_tasks` (714/761) | filters by `Task.project_id`; response has `project_id` only (no name). |
| GET `/api/tasks/summary` | `tasks_summary` (597) | counts only (not project-aware, includes tasks of any project). |
| POST / PATCH `/api/tasks`, `/api/tasks/{id}` | `create_task` (1125) / `update_task` (1250) | validate `project_id` against `Project` (so a hidden id would still be accepted unless blocked). |
| Recurring task copy | lines 464 / 542 | copies `project_id` into the next occurrence. |
| GET `/api/tasks/{id}`, comments, attachments, checklist | | `project_id` in the payload; attachments are files. |
| Delete project | `delete_project` does **not** delete or null tasks. |

### 2.19 Import / export

| Method + path | Function | Project involvement |
|---|---|---|
| POST `/import/{entity_type}` | `import_from_excel` (2759) | `partner-advance` loads **all** projects and maps `project_name` → `project_id` (a hidden project's name would resolve and be written to). `vendors`, `expenses`, `service-expenses`, `staff` have no project link. |
| (no export endpoint) | | |

### 2.20 DB backup page

| Method + path | Function | Note |
|---|---|---|
| GET/POST `/admin/backups`, GET/DELETE `/admin/backups/{file}` | `list_backups`, `create_backup`, `download_backup`, `delete_backup` | `pg_dump` of the **entire** database (backup dir `…/backup`, ADMIN only). Contains hidden projects in full; cannot be filtered per user. |
| POST `/admin/restart` | `restart_server` | n/a |

### 2.21 Other endpoints that carry project data indirectly (not in the requested list but relevant)

| Method + path | Why |
|---|---|
| GET `/customers`, `/inquiries` | list customers whose only projects are hidden (name leak; no FK, see 3.6). |
| GET `/staff`, `/vendors` | master lists; not project-scoped. |
| GET `/uploads/{path}` | serves purchase/task files by uuid path to any logged-in user (no project check). |
| POST `/upload` | stores purchase images / task attachments (folder only, no project). |
| Notifications (`/api/notifications`) | task notifications (see 5). |

### 2.22 Write paths that accept a `project_id` (must also refuse a hidden id)

`POST/PUT /customer-payments`, `/vendor-payments`, `/vendor-contracts`, `/loose-expenses`, `/purchases`, `/additional-work`, `/discounts`, `/staff-transactions`, `/partner-shares`, `POST /projects/{id}/distribute-profit`, `PUT/DELETE /projects/{id}`, `POST /projects/bulk-delete`, `POST /import/partner-advance`, `POST/PATCH /api/tasks`. None of these currently check anything except that the project exists.

---

## 3. Records that relate to more than one project, or only partly to a project

| # | Record | How it is shared / partial | Why it matters for hiding |
|---|---|---|---|
| 3.1 | **Bank Note / Cash Note rows** (`stafftransaction`, `ledger_type` BANK/CASH) | One flowing ledger per **person name** (`/ledger-persons`, `/ledger/{type}`). Each row has an *optional* `project_id`. Running balances mix project and non-project rows. | Hiding the project rows changes a person's balance; the person-level balance would no longer match what was actually given/received. Row-level (project_id) filtering is possible, but the **balance semantics** are a business decision. |
| 3.2 | **Staff (employee/partner) ledger** (`/staff/{id}/ledger`, StaffAccounts, StaffLedgerModal) | One balance per staff across all projects: advance − expense − settlement + salary + profit share. Rows may have a project. | Same as 3.1 – one running balance mixes hidden and visible rows. |
| 3.3 | **Profit-share transactions** (`stafftransaction` type PROFIT_SHARE) | Created per project, but live in the partner's personal ledger; description has the project **name**; partner "total settled" sums all SETTLEMENT rows (no project link at all). | Project name is embedded in text; settlements are project-agnostic (cannot be attributed). |
| 3.4 | **Partner shares** (`partnershare`) | One row per (project, partner, %). The partner is a shared Staff record. | Partner payout totals (`PartnerProfitSharing`) aggregate over projects. |
| 3.5 | **Vendor payments without a contract** | `vendorpayment` has `vendor_id + project_id`; a `vendorcontract` row is optional (325 payments / 0 contracts in prod copy). | The "Agency ledger" `vendor_summary` is built per vendor from payments, so vendor totals mix all projects unless every query filters by project. |
| 3.6 | **Client ↔ Customer** | Project `client_name` is plain text equal to `customer.name` (no FK). One customer can have many projects, some hidden, some visible. | A customer/inquiry record can reveal that a hidden project's client exists. |
| 3.7 | **Scope payments** (`customerpayment.scope_id`) | Payment belongs to a project *and* a scope of that project; scope "received/balance" is computed from `scope_id`. | Hidden together with the project; no cross-project issue, but scope-level sums use a different key than project-level sums. |
| 3.8 | **General expenses / Turnkey common expenses** (`generalexpense`, `serviceexpense`) | No project column. By definition shared across the business. | Not hideable by link. They contribute to dashboard profit and to company-level views. Their free-text may mention a project (0 matches in prod copy). |
| 3.9 | **Dashboard totals** | `total_revenue`, `total_vendor_payments` (incl. all staff EXPENSE rows, project or not), `total_profit` are global sums. | Staff EXPENSE rows without a project cannot be split from project ones today; a hidden project's customer/vendor payments are mixed into the same sum. |
| 3.10 | **Tasks** | `task.project_id` is one optional project, but a task title/description is free text. | Linked tasks reveal the project through `project_id` and any text. |
| 3.11 | **Legacy / DB-only tables** (`partnerprojectshare`, `vendorprojectcontract`) | FK to project but no model, 0 rows. | Nothing reads them today; they will block deletes and must be remembered in any cascade list. |
| 3.12 | **`Project.parent_id`** | DB column, no model, 0 rows. | If sub-projects ever exist, hiding a parent must also hide children. |

No table in the current models links one record to **two** projects directly (no many-to-many). The shared/partial cases are the balance and aggregate cases above.

---

## 4. Frontend places that compute totals themselves

All of these compute from lists already loaded in the browser (so hiding must work at the **data-source** level: if the list still contains a hidden project's rows, the totals are wrong too).

| File | Lines | What is computed | Source data |
|---|---|---|---|
| `components/Reports.js` | 89–93, 136–137, 148–153, 164–165 | per-project received / vendor-paid / profit table + CSV export, project PDF inputs, statement totals | `GET /projects`, `/vendor-payments`, `/customer-payments` |
| `components/CustomerPayments.js` | 116, 120–121 | total received; per-project paid / outstanding | `/customer-payments`, `/projects` |
| `components/VendorPayments.js` | 125, 132–133 | total paid; paid per (vendor, project) contract | `/vendor-payments`, `/projects`, `/vendor-contracts` |
| `components/LooseExpenses.js` | 114 | total of filtered rows | `/loose-expenses`, `/projects` |
| `components/Billing.js` | 141, 378–386 | filters all payments by project; sums extra/reduced work, discounts, total received | `/customer-payments` (all), `/additional-work`, `/discounts`, `/projects/{id}/ledger` |
| `components/Projects.js` | 167 | total value of filtered projects | `/projects` |
| `components/ProjectModal.js` | 81 | scope impact total (own form data) | form |
| `components/PartnerProfitSharing.js` | 100–102, 297, 459 | total net profit, total partner payouts, allocated payouts, share % sum | `/partner-shares/completed-projects`, `/staff-transactions` |
| `components/StaffAccounts.js` | 123–140 | per-staff advance / expense / settlement / profit-share / salary totals and balance | `/staff-transactions` (**all**), `/projects`, `/staff` |
| `components/StaffLedgerModal.js` | 189–197, 342–349 | totals & balance (incl. profit share) | `/staff-transactions?staff_id=` |
| `components/StaffTransactions.js` | 109 (per-staff balance), 190–233 (project name lookup + project filter + export columns) | balance in the Bank/Cash note staff view | `/staff-transactions`, `/projects`, `/ledger-persons` |
| `components/ProjectLedger.js` | 151–166, 249–304, 423 | CSV export of ledger/vendor summary; uses server totals for cards | `/projects/{id}/ledger` |
| `components/ProjectList.js`, `ProjectDetailsModal.js` | 50 / 19 | per-project analytics cards | `/analytics/project/{id}` |
| `components/Dashboard.js` | 375–387 | profit % and expense ratios (derived from server totals) | `/analytics/dashboard` |
| `components/GlobalSearch.js` | 85 | total hit count | `/search` |
| `components/GeneralExpenses.js`, `ServiceExpenses.js`, `ExpenseList.js`, `PersonalLoans.js` | 133 / 84 / 85 / 131–153 | totals of non-project data | not project-linked |
| `utils/pdfGenerator.js` | 19 `reduce(...)` calls; project-bearing generators at: `generateProjectProfitabilityPDF` (104), `generateCustomerStatementPDF` (233), `generateCustomerReceiptPDF` (282), `generateVendorVoucherPDF` (328), `generateAllProjectsReportPDF` (375), `generateLooseExpensesReportPDF` (451), `generateClientPaymentsReportPDF` (492), `generateAgencyLedgerPDF` (532), `generateAgencyPaymentsReportPDF` (577), `generateProjectLedgerPDF` (664), `generateStaffLedgerPDF` (835), `generateAdditionalWorkPDF` (1219), `generateScopeAndPaymentDetailsPDF` (1321), `generateBillingInvoicePDF` (1539), `generatePartnerProfitSharingPDF` (1806) | all PDF totals/balances | arrays passed from the pages above |

Where the **project name** is resolved client-side from `/projects`: `StaffTransactions.js` (190, 233, 429 – unknown ids fall back to the text **"On Account / Office"**, which would silently show a wrong label for a hidden project's rows), `StaffLedgerModal.js`, `StaffAccounts.js`, `PartnerProfitSharing.js`, `LooseExpenses.js`, `CustomerPayments.js`, `VendorPayments.js`, `PurchaseTracking.js`, task pages (`tasks/*`, via `/api/tasks/projects`).

---

## 5. Other things that could leak a hidden project's name or amount

| # | Vector | Detail |
|---|---|---|
| 5.1 | **Global search** | `GET /search`: matches/shows `Project.name`, client, description, contract amount; client/agency payments and loose expenses show `Project.name` in the subtitle; **staff transactions** (searched without project join) match on description text (profit-share text carries the project name); **customers/inquiries** matched by name. Deep-link payload `open: {modal, id}` exposes the id. |
| 5.2 | **Profit-share description** | `"Profit share (x%) from project: <name>"` stored permanently in `stafftransaction.description` (line 2240); shown in staff ledgers, staff PDFs, search, Bank/Cash note. |
| 5.3 | **Free-text fields** | `description`, `notes`, `reference`, `person_name`, `paid_by`, task `title/description/comments` can contain a project name or amount. Probe on `aemje_prod_copy`: 0 hits in `generalexpense`, `serviceexpense` and project-less `stafftransaction`; **not probed**: task text, loan notes, loose/vendor descriptions. |
| 5.4 | **Notifications** | `notification.title/body` contain `"<task code>: <task title>"` (scheduler.py 118/150, service.py). No project column, but titles may name a project; any notification already stored stays. Frontend toasts/desktop notifications repeat the text (`NotificationBell.js`, `lib/notificationAlerts.js`); `shownIds` in localStorage is ids only. |
| 5.5 | **Task links** | `Task.project_id` is returned by `GET /api/tasks`, `/api/tasks/{id}` and used as a filter. Project name appears via `/api/tasks/projects` (active projects only). Hidden-project tasks, their checklists, attachments, comments and `TaskActivity` rows stay visible. |
| 5.6 | **Activity logs** | Only `TaskActivity` exists (task-level). There is **no** audit log for finance tables. Server logs (`logging.error`, `print(traceback)` in `get_project_ledger`, uvicorn access logs) contain project **ids** and sometimes entity ids, not names/amounts. |
| 5.7 | **PDFs / CSVs (browser)** | Everything in `pdfGenerator.js` (section 4) writes project name, client name, contract/received/spent amounts into files that live outside the app. `ProjectLedger.js` and `Reports.js` build CSVs inline. Files already downloaded cannot be recalled. |
| 5.8 | **DB backups** | `/admin/backups` produces a full `pg_dump` (all rows, hidden included) downloadable by ADMIN, stored under `backup/`. Restore = full data. |
| 5.9 | **Uploaded files** | `GET /uploads/{path}` serves any file by uuid path to any logged-in user (selfies need ADMIN). Purchase photos (`loosepurchase.image_url`) and task attachments have no project check. |
| 5.10 | **Import** | `POST /import/partner-advance` resolves `project_name` against **all** projects and writes `project_id`. Error messages don't reveal names, but it silently attaches rows to a hidden project. |
| 5.11 | **Caches** | None server-side. Frontend: only component state (lost on reload) and `localStorage` (`user`, `token`, `page-history` – page ids, UI prefs). The browser/HTTP cache may hold earlier `GET /api/...` responses (HTTP cache headers were not checked). |
| 5.12 | **Dashboard / counts** | `total_projects`, `active_projects`, revenue/expense/profit and task counts are visible to users who may not otherwise see projects; counts alone can leak the existence of a hidden project. |
| 5.13 | **Customer / client lists** | `GET /customers`, `/inquiries`, GlobalSearch "Clients": client name = project's client. |
| 5.14 | **Agency / vendor lists** | `GET /vendors`: vendor existence/contact is project-agnostic. A vendor who only worked on hidden projects is still listed; `vendor_summary` in the ledger exposes per-vendor paid totals per project. |
| 5.15 | **Staff / partner master** | partner ↔ project mapping (`partnershare`) and `total_settled` per partner. |
| 5.16 | **Error responses** | `get_project_ledger` returns a 500 with full traceback text in `detail` (includes ids and exception text); other routes return `"Project not found"` – the 404 vs 403 distinction can reveal existence. |
| 5.17 | **Existing orphan/side-effects** | `delete_project` raw-SQL cascade is incomplete (misses `projectdiscount`, `task`, legacy tables), so any "hidden" semantics must not reuse delete code. |

---

## 6. Open questions for the design step (no code yet)

1. **Balances** – for Bank/Cash note and staff ledgers (3.1–3.3), should a hidden project's rows be removed from the running balance (balance changes) or only masked? The same question applies to dashboard totals (3.9).
2. **Profit-share rows and settlements** – hide rows with `project_id` of a hidden project only, or also settlements for the partner? (3.3)
3. **Customers/inquiries and vendors** – hide a customer who only has hidden projects? Match is by name only (3.6).
4. **Tasks** – hide tasks linked to a hidden project entirely, or keep the task and drop only the project link/name?
5. **Free text** – is it acceptable that names inside descriptions of non-project rows (staff transactions with project name text) can only be fixed by data, not by filter?
6. **Backups / downloaded PDFs / existing notifications** – out of reach of any filter; confirm whether they are in scope.
7. **Who is "allow-listed owner"** – a user flag, a role, or a setting; and whether it must also unlock search, dashboard and exports.

---

## Coverage (Step B1)

**B1** = handled now: unless a hide manager sends `X-Show-Hidden: 1`, hidden projects and their rows are treated as not existing. Helpers live in `backend/core/hidden.py`. Paths are relative to `/api`.

| Area | Endpoint | Status | Note |
|---|---|---|---|
| Projects | `GET /projects` | **B1** | list leaves out hidden; fields stripped unless can_manage |
| Projects | `GET /projects/{id}` | **B1** | 404 if hidden; fields stripped |
| Projects | `PUT /projects/{id}` | **B1** | 404 if hidden; fields stripped |
| Projects | `POST /projects` | **B1** | fields stripped; a new project is never hidden |
| Projects | `DELETE /projects/{id}` | **B1** | 404 if hidden; 400 for manager showing hidden; removes hide log first |
| Projects | `POST /projects/bulk-delete` | **B1** | 404 if hidden; 400 for manager showing hidden; removes hide log first |
| Projects | `GET /projects/{id}/ledger` | **B1** | 404 if hidden |
| Projects | `GET /analytics/project/{id}` | **B1** | 404 if hidden |
| Projects | `POST /projects/{id}/distribute-profit` | **B1** | 404 if hidden |
| Extra work | `GET/POST /additional-work` | **B1** | list filtered; row and target project checked |
| Extra work | `PUT/DELETE /additional-work/{id}` | **B1** | list filtered; row and target project checked |
| Discounts | `GET/POST /discounts` | **B1** | list filtered; row and target project checked |
| Discounts | `PUT/DELETE /discounts/{id}` | **B1** | list filtered; row and target project checked |
| Partner shares | `GET /partner-shares/completed-projects` | **B1** | hidden projects and their settlements left out of totals |
| Partner shares | `POST /partner-shares` | **B1** | 404 if hidden |
| Partner shares | `DELETE /partner-shares/{id}` | **B1** | 404 if hidden |
| Client payments / billing | `GET/POST /customer-payments` | **B1** | list filtered; row, project and scope checked |
| Client payments / billing | `PUT/DELETE /customer-payments/{id}` | **B1** | list filtered; row, project and scope checked |
| Agency contracts | `GET/POST /vendor-contracts` | **B1** | list filtered; row and target project checked |
| Agency contracts | `PUT/DELETE /vendor-contracts/{id}` | **B1** | list filtered; row and target project checked |
| Agency payments | `GET/POST /vendor-payments` | **B1** | list filtered; row and target project checked |
| Agency payments | `PUT/DELETE /vendor-payments/{id}` | **B1** | list filtered; row and target project checked |
| Agency / vendor master | `GET/POST /vendors` | no project link | not filtered: a vendor used only on hidden projects is still listed |
| Agency / vendor master | `GET/PUT /vendors/{id}` | no project link | not filtered: a vendor used only on hidden projects is still listed |
| Agency / vendor master | `DELETE /vendors/{id}` | no project link | delete fails (DB foreign key) if hidden rows use the vendor |
| Agency / vendor master | `POST /vendors/bulk-delete` | **B1** | query parameterised (was injectable) |
| Loose expenses | `GET/POST /loose-expenses` | **B1** | list filtered; row and target project checked |
| Loose expenses | `PUT/DELETE /loose-expenses/{id}` | **B1** | list filtered; row and target project checked |
| Purchases | `GET/POST /purchases` | **B1** | list filtered; row and target project checked |
| Purchases | `PUT/DELETE /purchases/{id}` | **B1** | list filtered; row and target project checked |
| Files | `GET /uploads/{path}` | **B1** | 404 for a file used only by hidden purchases; task attachments are B2 |
| Files | `POST /upload` | no project link |  |
| Turnkey / general expenses | `GET/POST /service-expenses` | no project link | company-level tables |
| Turnkey / general expenses | `PUT/DELETE /service-expenses/{id}` | no project link | company-level tables |
| Turnkey / general expenses | `GET/POST /general-expenses` | no project link | company-level tables |
| Turnkey / general expenses | `PUT/DELETE /general-expenses/{id}` | no project link | company-level tables |
| Turnkey / general expenses | `POST /general-expenses/bulk-delete` | no project link | company-level tables |
| Clients | `GET/POST /customers` | not decided | linked by name only, not filtered |
| Clients | `PUT/DELETE /customers/{id}` | not decided | linked by name only, not filtered |
| Clients | `GET/POST /inquiries` | not decided | linked by name only, not filtered |
| Clients | `PUT/DELETE /inquiries/{id}` | not decided | linked by name only, not filtered |
| Dashboard | `GET /analytics/dashboard` | B2 |  |
| Reports | `(Reports page)` | B2 | no backend report route; the page reads the B1-filtered lists and analytics |
| Search | `GET /search` | B2 |  |
| Staff / bank / cash ledgers | `GET/POST /staff-transactions` | B2 |  |
| Staff / bank / cash ledgers | `PUT/DELETE /staff-transactions/{id}` | B2 |  |
| Staff / bank / cash ledgers | `POST /staff-transactions/bulk-delete` | B2 |  |
| Staff / bank / cash ledgers | `GET /staff/{id}/ledger` | B2 |  |
| Staff / bank / cash ledgers | `GET /ledger/{type}` | B2 |  |
| Staff / bank / cash ledgers | `GET /ledger-persons/{type}` | B2 |  |
| Staff / bank / cash ledgers | `DELETE /staff/{id}` | B2 | also deletes staff transactions, including hidden-project ones |
| Staff / bank / cash ledgers | `POST /staff/bulk-delete` | B2 | also deletes staff transactions, including hidden-project ones |
| Tasks | `GET /tasks/projects` | B2 |  |
| Tasks | `GET /tasks` | B2 |  |
| Tasks | `GET /tasks/summary` | B2 |  |
| Tasks | `POST /tasks` | B2 |  |
| Tasks | `GET/PATCH/DELETE /tasks/{id}` | B2 |  |
| Tasks | `/tasks/{id}/checklist, attachments, comments, review` | B2 |  |
| Tasks | `recurring task copy` | B2 |  |
| Notifications | `/notifications` | B2 |  |
| Notifications | `scheduler jobs` | B2 |  |
| DB backup | `GET/POST /admin/backups` | B2 |  |
| DB backup | `GET/DELETE /admin/backups/{file}` | B2 |  |
| Import / export | `POST /import/{entity_type}` | B2 | partner-advance import can still attach rows to a hidden project |
