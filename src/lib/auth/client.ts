"use client";

import { createAuthClient } from "better-auth/react";

/**
 * Browser auth client. Calls go through /api/auth/*, where rate limiting and
 * origin checks apply. Never import server auth code into client components.
 */
export const authClient = createAuthClient();
