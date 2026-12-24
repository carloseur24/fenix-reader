/**
 * React binding for the reader's own manual payment requests.
 *
 * The query is scoped by RLS; this hook never passes a user id. A failed read
 * is a quiet empty list: the account menu still shows the plan and support,
 * and the upgrade sheet can still accept a new request.
 */
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../auth/use-auth';
import { fetchMyPaymentRequests } from './requests';
import type { PaymentRequestRecord } from './types';

export interface PaymentRequestsView {
  readonly loading: boolean;
  readonly requests: readonly PaymentRequestRecord[];
  readonly error: boolean;
  readonly refresh: () => void;
}

export function usePaymentRequests(limit = 3): PaymentRequestsView {
  const auth = useAuth();
  const [requests, setRequests] = useState<readonly PaymentRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [nonce, setNonce] = useState(0);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (!auth.user) {
      setRequests([]);
      setLoading(false);
      setError(false);
      return undefined;
    }

    let alive = true;
    setLoading(true);
    setError(false);

    void fetchMyPaymentRequests(limit)
      .then((rows) => {
        if (!alive) return;
        setRequests(rows);
        setLoading(false);
      })
      .catch(() => {
        if (!alive) return;
        setRequests([]);
        setError(true);
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [auth.user, limit, nonce]);

  return { loading, requests, error, refresh };
}
