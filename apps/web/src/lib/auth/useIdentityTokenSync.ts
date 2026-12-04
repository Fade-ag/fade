"use client";

import { getAccessToken, getIdentityToken, useIdentityToken, usePrivy } from "@privy-io/react-auth";
import { useEffect } from "react";
import { connectIdentityTokens, disconnectIdentityTokens } from "./token";

/** getAccessToken() refreshes the session when it is about to expire (and stores a new identity token). */
async function refreshIdentityToken() {
  await getAccessToken();
  try {
    // Re-reads the identity token from Privy (users/me), so it is the current one.
    return await getIdentityToken();
  } catch {
    return null;
  }
}

/** Feeds getFreshIdentityToken() (@/lib/auth/token). Call once, inside <PrivyProvider>. */
export function useIdentityTokenSync() {
  const { identityToken } = useIdentityToken();
  const { ready, authenticated } = usePrivy();

  useEffect(() => {
    connectIdentityTokens({
      token: ready && authenticated ? identityToken : null,
      authenticated: ready && authenticated,
      refresh: refreshIdentityToken,
    });
  }, [identityToken, ready, authenticated]);

  useEffect(() => () => disconnectIdentityTokens(), []);
}
