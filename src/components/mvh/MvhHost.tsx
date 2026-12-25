/**
 * Page-level MVH host: first-run onboarding, edit sheet and milestone toast.
 *
 * Mounted once on `/library` and once on `/read/*`. It is entirely local: no
 * account or network state is needed. Milestones arrive from the recorder via
 * a window event so a reader island can trigger the toast without sharing a
 * React root with the host.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { useMvh } from '../../lib/mvh';
import {
  onMvhEditRequest,
  onMvhMilestone,
  saveMvhProfile,
} from '../../lib/mvh/store';
import type { MvhMilestoneDetail, MvhProfile } from '../../lib/mvh/types';
import MvhOnboarding from './MvhOnboarding';
import MvhShareSheet from './MvhShareSheet';
import './mvh.css';

const MILESTONE_TTL_MS = 5000;

/** Existing E2E specs start on a fresh shelf; never block them with the first-run sheet. */
function isE2ePage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('e2e') === '1';
  } catch {
    return false;
  }
}

export default function MvhHost() {
  const { t } = useT();
  const { snapshot, summary } = useMvh();
  const [suppressFirstRun] = useState(isE2ePage);
  const [editOpen, setEditOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [toast, setToast] = useState<{ id: number; detail: MvhMilestoneDetail } | null>(
    null,
  );
  const toastTimer = useRef<number | null>(null);

  useEffect(
    () =>
      onMvhEditRequest(() => {
        if (snapshot.loaded) setEditOpen(true);
      }),
    [snapshot.loaded],
  );

  useEffect(
    () =>
      onMvhMilestone((detail) => {
        if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
        const id = Date.now();
        setToast({ id, detail });
        toastTimer.current = window.setTimeout(() => {
          toastTimer.current = null;
          setToast(null);
        }, MILESTONE_TTL_MS);
      }),
    [],
  );

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const firstRun = snapshot.loaded && !summary.onboarded && !suppressFirstRun;
  const profile: MvhProfile = snapshot.state.profile;

  const save = async (
    values: Pick<MvhProfile, 'floorPages' | 'targetPages' | 'reminderWindow'>,
  ) => {
    setEditOpen(false);
    await saveMvhProfile({ ...values, onboarded: true });
  };

  const dismissFirstRun = () => {
    // Skipping still writes defaults so the sheet does not reappear on every
    // open; the reader can edit the profile from the status chip later.
    void saveMvhProfile({
      floorPages: profile.floorPages,
      targetPages: Math.max(profile.floorPages, profile.targetPages),
      reminderWindow: profile.reminderWindow,
      onboarded: true,
    });
  };

  const closeSheet = () => {
    if (firstRun) {
      dismissFirstRun();
      return;
    }
    setEditOpen(false);
  };

  const closeShare = useCallback(() => setShareOpen(false), []);

  const openShare = useCallback(() => {
    if (toastTimer.current !== null) {
      window.clearTimeout(toastTimer.current);
      toastTimer.current = null;
    }
    setToast(null);
    setEditOpen(false);
    setShareOpen(true);
  }, []);

  return (
    <>
      {firstRun || editOpen ? (
        <MvhOnboarding
          mode={firstRun ? 'first' : 'edit'}
          profile={profile}
          onClose={closeSheet}
          onShare={firstRun ? undefined : openShare}
          onSave={(values) => void save(values)}
        />
      ) : null}

      {shareOpen && snapshot.loaded ? <MvhShareSheet onClose={closeShare} /> : null}

      {toast ? (
        <div
          className="mvh-toast"
          role="status"
          aria-live="polite"
          data-mvh-milestone={toast.detail.kind}
          data-mvh-milestone-pages={toast.detail.pagesRead}
        >
          <div className="mvh-toast__copy">
            <p className="mvh-toast__title">
              {toast.detail.kind === 'floor'
                ? t('mvh.floorMilestoneTitle', {
                    floor: toast.detail.floorPages,
                  })
                : t('mvh.targetMilestoneTitle', {
                    target: toast.detail.targetPages,
                  })}
            </p>
            <p className="mvh-toast__body">
              {toast.detail.kind === 'floor'
                ? t('mvh.floorMilestoneBody', { streak: toast.detail.streak })
                : t('mvh.targetMilestoneBody')}
            </p>
          </div>
          <button
            type="button"
            className="mvh-toast__share"
            data-mvh-share-open=""
            onClick={openShare}
          >
            {t('mvh.shareAction')}
          </button>
          <button
            type="button"
            className="mvh-toast__close"
            aria-label={t('mvh.close')}
            title={t('mvh.close')}
            onClick={() => setToast(null)}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      ) : null}
    </>
  );
}
