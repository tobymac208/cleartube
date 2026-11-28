import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import type { Passkey, User } from "@cleartube/shared";
import { api } from "./api";

export { browserSupportsWebAuthn as passkeysSupported };

/** Turn WebAuthn browser errors into something a person can act on. */
export function passkeyErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === "NotAllowedError") return "The passkey request was cancelled or timed out.";
    if (err.name === "InvalidStateError") return "This device already has a passkey for ClearTube.";
    return err.message;
  }
  return "Something went wrong with the passkey.";
}

/** Create a passkey on this device and save it to the account. */
export async function addPasskey(name: string): Promise<Passkey> {
  const { challengeId, options } = await api.passkeys.registrationOptions();
  const response = await startRegistration({
    optionsJSON: options as PublicKeyCredentialCreationOptionsJSON,
  });
  return api.passkeys.register({ challengeId, response, name });
}

/** Sign in with any passkey this device holds for ClearTube. */
export async function signInWithPasskey(): Promise<User> {
  const { challengeId, options } = await api.passkeys.loginOptions();
  const response = await startAuthentication({
    optionsJSON: options as PublicKeyCredentialRequestOptionsJSON,
  });
  return api.passkeys.login({ challengeId, response });
}
