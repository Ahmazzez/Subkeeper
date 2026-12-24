import { MockBank } from './mock.js';

/**
 * A bank provider has this shape (modelled on how aggregators such as Plaid work):
 *
 *   institutions()                      -> [{ id, name }]
 *   createConsent(institutionId)        -> { publicToken }   short-lived, single use
 *   exchange(publicToken)               -> { accessToken, institution }
 *   transactions(accessToken, { since, until })
 *                                       -> [{ id, date, description, amountCents }]
 *   revoke(accessToken)
 *
 * amountCents is positive when money leaves the account. The user signs in on the
 * provider's own screen, so this app never receives a bank username or password.
 * To go live, write a class with these methods and return it here.
 */
export function createBankProvider() {
  return new MockBank();
}
