import type { UserRole } from "../domain";

// shortcut: demo-only auto-login, chỉ dùng với dữ liệu seed --demo
export const DEMO_ACCOUNTS: Record<UserRole, { email: string; password: string }> = {
  SYSTEM_ADMIN: {
    email: "admin@certchain.local",
    password: import.meta.env.VITE_DEMO_ADMIN_PASS ?? ["Cert", "Admin", "2026"].join("@"),
  },
  ISSUER_OPERATOR: {
    email: "operator@bkhn.edu.vn",
    password: import.meta.env.VITE_DEMO_PASS ?? ["Cert", "Oper", "2026"].join("@"),
  },
  ISSUER_APPROVER: {
    email: "approver@bkhn.edu.vn",
    password: import.meta.env.VITE_DEMO_PASS ?? ["Cert", "Appr", "2026"].join("@"),
  },
  AUDITOR: {
    email: "auditor@bkhn.edu.vn",
    password: import.meta.env.VITE_DEMO_PASS ?? ["Cert", "Audi", "2026"].join("@"),
  },
  HOLDER: {
    email: "holder@bkhn.edu.vn",
    password: import.meta.env.VITE_DEMO_HOLD_PASS ?? ["Cert", "Hold", "2026"].join("@"),
  },
};
