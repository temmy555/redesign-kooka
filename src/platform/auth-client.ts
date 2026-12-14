"use client";

import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  sessionOptions: { refetchInterval: 60 * 60 * 24 },
});
