# DESIGN.md — CertChain Academic Azure Design System
> Inspired by [`VoltAgent/awesome-design-md`](https://github.com/VoltAgent/awesome-design-md) (Academic Azure · Bright Marine 1D Light-Only Specification)

## 1. Brand Identity & Visual Direction
- **Brand Mark**: **Azure 3-Layer Isometric Monolith (`/logo.svg`)**. Vector `1:1` nền trong suốt gồm 3 vòm isometric đồng tâm theo chiều sâu bảng màu Academic Azure (`#075985` L3 EVM, `#0284C7` L2 Merkle, `#38BDF8` L1 Canonical Payload với mặt đỉnh trắng băng `#FFFFFF`/`#E0F2FE`), hiển thị trực tiếp không khung hộp qua `.brand-logo-frame`.
- **Aesthetic Philosophy**: **Academic Azure & Cryptographic Precision (1D — Bright Marine Azure, Light Mode Only)**.
  - Educational trust and readability: cool ice-slate surfaces (`#F8FAFC` / `#FFFFFF`) paired with Bright Marine Azure (`#0284C7` / `#075985`).
  - **Soft Ice-Azure Internal Sidebar (`#F0F9FF`, border `#BAE6FD`, active pill `#0284C7`)**: airily separates console navigation from crisp white data workspaces without heavy dark panels.
  - Frosted glass sticky navigation headers (`backdrop-filter: blur(12px)`), subtle Azure Hero micro-grid (`28px × 28px`), and double-hairline Azure frame on `.certificate-sheet`.
  - Semantic verification colors remain strictly reserved for cryptographic verification states (`VALID`, `REVOKED`, `INDETERMINATE`, `PENDING_CHAIN`) so they never clash with the Ocean Blue brand palette.

## 2. Color Tokens (Light Mode)

| Token | Value | Purpose |
| :--- | :--- | :--- |
| `--bg-canvas` | `#F8FAFC` | Main page background |
| `--bg-surface` | `#FFFFFF` | Card, table, header, footer, modal surface |
| `--bg-subtle` | `#F1F5F9` | Secondary blocks, code cells, hover states |
| `--bg-elevated` | `#FFFFFF` | Floating cards, toast surfaces |
| `--bg-header-glass` | `rgba(255, 255, 255, 0.92)` | Frosted sticky header & console topbar |
| `--bg-inverse` | `#0284C7` | Primary buttons, active nav pills |
| `--bg-inverse-hover` | `#0369A1` | Primary button hover state |
| `--brand-deep` | `#075985` | Sidebar labels, KPI numerals, certificate recipient |
| `--brand-tint` | `#E0F2FE` | Hero protocol badge, soft marine highlights |
| `--brand-tint-border` | `#7DD3FC` | Hero border, certificate inner hairline |
| `--brand-sidebar-bg` | `#F0F9FF` | Fixed Console Sidebar soft ice-azure background |
| `--brand-sidebar-border` | `#BAE6FD` | Console Sidebar border & card dividers |
| `--brand-sidebar-active` | `#0284C7` | Active Console Sidebar navigation pill background |
| `--brand-sidebar-active-border` | `#0369A1` | Active Console Sidebar navigation pill border |
| `--text-primary` | `#0F172A` | Headings, primary data, active navigation |
| `--text-secondary` | `#475569` | Body copy, descriptions, table labels |
| `--text-muted` | `#64748B` | Eyebrows, captions, timestamps, hashes |
| `--text-inverse` | `#FFFFFF` | Text inside primary Azure buttons |
| `--border` | `#E2E8F0` | Standard 1px structural dividers |
| `--border-strong` | `#0284C7` | Active focus rings & certificate sheet outer border |
| `--status-info-bg` | `#E0F2FE` | Technical / process info badges |
| `--status-info-fg` | `#0369A1` | Technical / process info text |
| `--status-valid-bg` | `#ECFDF5` | Verified / Active / Confirmed background |
| `--status-valid-fg` | `#047857` | Verified / Active / Confirmed text |
| `--status-warn-bg` | `#FFFBEB` | Pending / Draft / Indeterminate background |
| `--status-warn-fg` | `#B45309` | Pending / Draft / Indeterminate text |
| `--status-danger-bg` | `#FEF2F2` | Revoked / Invalid / Tampered background |
| `--status-danger-fg` | `#B91C1C` | Revoked / Invalid / Tampered text |
| `--radius-pill` | `9999px` | Full pill geometry token for status pills & buttons |
| `--radius-btn` | `var(--radius-pill)` | Action buttons, nav pills, segmented tabs, paired search bars |

## 2.1. Shape & Interactive Control Geometry
- **Pill Controls (`--radius-btn: 9999px`)**: Applied uniformly to all action buttons (`.btn-primary`, `.btn-secondary`, `.btn-danger`, `.btn-danger-outline`, `.btn-ghost` across default/`sm`/`xs` sizes), utility triggers (`.file-upload-btn`, `.session-switch-btn`, `.notice-dismiss`, `.sample-code-chip`), navigation/tabs (`.nav-item`, `.sidebar-link`, `.segmented-tabs`, `.seg-btn`), and paired lookup search bars (`.header-search-form`, `.hero-input-wrap`, `.search-bar input`).
- **Balanced Pill Padding & Accessibility**: Horizontal padding scales proportionally with control height (`18px` default, `14px` `.btn-sm`, `11px` `.btn-xs`, `24px` `.hero-submit-btn`) while preserving a single-row `.site-header` at `1440px`. Keyboard focus renders a rounded Azure focus ring (`2px solid var(--border-strong)`, `outline-offset: 2px`) via `:focus-visible`.
- **Card & Form Surface Hierarchy**: Multi-line selectable cards (`.role-select-card`, `.batch-item`, `.cred-chip`) remain at `8px`, structural cards/panels/modals at `10px`–`12px`, standard form inputs/selects/textareas at `6px`–`8px`, and static technical metadata badges at `4px`.

## 3. Typography Scale
- **Primary Sans (`--font-sans`)**: `'Inter'`, `-apple-system`, `BlinkMacSystemFont`, `'Segoe UI'`, sans-serif.
  - Display Hero: `clamp(1.85rem, 3vw, 2.65rem)`, weight `700`, tracking `-0.035em`, line-height `1.12`.
  - Page Title (`H1`): `1.5rem`, weight `600`, tracking `-0.025em`.
  - Section Heading (`H2`): `1.125rem`, weight `600`, tracking `-0.02em`.
  - Body Standard: `0.9rem`, weight `400`, line-height `1.55`.
- **Cryptographic Mono (`--font-mono`)**: `'JetBrains Mono'`, `'SFMono-Regular'`, `Consolas`, monospace.
  - Used for all Keccak-256 / SHA-256 digests (`0x...`), Merkle roots, Ethereum wallet addresses, Chain IDs, and JSON payloads.

## 4. Dual-Mode Product Architecture (Public Website vs. Internal Console)

### Mode A: Public Website (`surfaceMode = "public"`)
1. **Sticky Website Header & Navigation Bar (`<header class="site-header">`)**:
   - **Brand Identity**: `/logo.svg` (borderless via `.brand-logo-frame`) + title `CertChain` & subtitle `BLOCKCHAIN CREDENTIAL REGISTRY`.
   - **Primary Public Navigation (`<nav class="site-nav">`)**:
     - `Trang chủ` (`home`)
     - `Xác thực Chứng chỉ` (`verifier`)
     - `Danh bạ Đơn vị Đào tạo` (`directory`)
     - `Chuẩn Kỹ thuật & Mật mã` (`standards`)
   - **Header Actions**: Quick certificate lookup input and primary CTA `"Cổng Quản lý / Đăng nhập →"`.
2. **Standard 4-Column Website Footer (`<footer class="site-footer">`)**:
   - Column 1: Brand mark (`/logo.svg`), mission statement, and protocol version.
   - Column 2: Public Website Sitemap links.
   - Column 3: Cryptographic & Technical Standards (`RFC 8785 JCS`, `Keccak-256`, `SHA-256`, `Merkle Proof`, `EIP-155`).
   - Column 4: Network & Smart Contract metadata (`Chain ID 31337`, `CertificateRegistry`).

### Mode B: System Login Gate (`/login`)
- Triggered when clicking **"Cổng Quản lý / Đăng nhập →"** from the Public Website or accessing a protected `/console/*` route while unauthenticated.
- Displays a centered architectural login card (`max-width: 480px`) with:
  1. Email and Password form fields (with password visibility toggle and inline 401/403 error display).
  2. In `DEV` mode only (`import.meta.env.DEV`), a quick-fill chip grid for the 4 seeded demo roles (populates fields without auto-submitting).
  3. On authentication, Backend sets an `HttpOnly` cookie (`certchain_access_token`) so reloads preserve the session via `GET /v1/auth/me`, and `/console/*` routes + Sidebar items are guarded by RBAC (`ROLE_ALLOWED_CONSOLE_PAGES`).

### Mode C: Internal Management Console (`surfaceMode = "console"`)
1. **Fixed Left Sidebar (`<aside class="app-sidebar">`)**:
   - Soft Ice-Azure sidebar (`#F0F9FF`, border `#BAE6FD`) with top brand header (`/logo.svg` + `CertChain Console`).
   - Active Session Card (displayName, email, current Role badge, organization switcher when managing multiple orgs, **"Đăng xuất"** button).
   - **Vận hành Đơn vị (Issuer Workspace)**:
     - `Tổng quan Đơn vị` (`overview`)
     - `Lô phát hành (Batches)` (`batches`)
     - `Sổ Chứng chỉ (Credentials)` (`credentials`)
     - `Khóa học & Học viên` (`catalog`)
   - **Quản trị & Kiểm toán (Governance)**:
     - `Quản trị Tổ chức (Admin)` (`admin`)
     - `Nhật ký Kiểm toán (Audit Trail)` (`events`)
   - Bottom Sidebar Footer: Off-chain API / target Chain ID status + `"← Về Website Công khai"` button.
2. **Main Console Workspace (`<div class="app-workspace">`)**:
   - **Top Workspace Header (`.workspace-topbar`)**: Breadcrumb, quick certificate search, and `"Xác thực ↗"` shortcut.
   - **Semantic Data Tables (`<table class="data-table">`)** & **6-Step Merkle Batch Pipeline**.
