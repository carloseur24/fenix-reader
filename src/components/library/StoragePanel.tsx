import { useEffect, useState } from 'react';
import {
  buildArtifactsMarkdown,
  buildExportFilename,
  countExportItems,
  downloadTextFile,
  loadArtifactsExportData,
  type ArtifactsExportLabels,
} from '../../lib/artifacts';
import {
  readStorageInfo,
  requestPersistence,
  type StorageInfo,
} from '../../lib/storage';
import { useT, type MessageKey } from '../../i18n';
import { formatBytes } from './format';

interface StoragePanelProps {
  bookCount: number;
  /** Bumped after import/delete so the usage number is re-read. */
  refreshToken: number;
}

interface ExportNotice {
  ok: boolean;
  text: string;
}

/**
 * How much room the library has left, and the two buttons that protect it.
 *
 * The note about iOS is not boilerplate: WebKit may clear script-writable
 * storage after seven days without a visit, and persistence is the only
 * mitigation the page can request. Saying so beats a silent loss.
 *
 * The export button is the other mitigation: persistence can still be
 * declined or evicted, so one Markdown file gets the reader's notes and
 * bookmarks out of the browser entirely.
 */
export default function StoragePanel({ bookCount, refreshToken }: StoragePanelProps) {
  const { t } = useT();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportNotice, setExportNotice] = useState<ExportNotice | null>(null);
  // Store the key, not the sentence: a locale change must re-render this line.
  const [persistKey, setPersistKey] = useState<MessageKey | null>(null);

  useEffect(() => {
    let alive = true;
    setFailed(false);

    readStorageInfo()
      .then((next) => {
        if (alive) setInfo(next);
      })
      .catch(() => {
        if (!alive) return;
        setInfo({ supported: false, canPersist: false });
        setFailed(true);
      });

    return () => {
      alive = false;
    };
  }, [refreshToken]);

  const askPersistence = async () => {
    setAsking(true);
    try {
      const granted = await requestPersistence();
      if (granted === null) {
        setPersistKey('shelf.storageUnsupported');
        return;
      }
      setInfo((previous) => (previous ? { ...previous, persisted: granted } : previous));
      const secure =
        typeof window === 'undefined' || window.isSecureContext !== false;
      setPersistKey(
        granted
          ? 'shelf.storageBecamePersistent'
          : secure
            ? 'shelf.storageDeclined'
            // A service worker cannot register over plain HTTP, so an install
            // prompt does not exist either. Promising one would be a lie.
            : 'shelf.storageNeedsHttps',
      );
    } finally {
      setAsking(false);
    }
  };

  /**
   * Notes and bookmarks have no server and no export until now. One Markdown
   * file for the whole shelf beats a per-book button: a reader backing up is
   * protecting everything, not the book that happens to be open.
   */
  const exportArtifacts = async () => {
    if (exporting) return;

    setExporting(true);
    setExportNotice(null);
    try {
      const data = await loadArtifactsExportData();
      const count = countExportItems(data);
      if (count === 0) {
        setExportNotice({ ok: true, text: t('shelf.exportEmpty') });
        return;
      }

      const labels: ArtifactsExportLabels = {
        title: t('artifacts.title'),
        bookmarks: t('artifacts.bookmarks'),
        notes: t('artifacts.notes'),
        missingBook: t('shelf.exportMissingBook'),
        empty: t('shelf.exportEmpty'),
        exportedOn: (date) => t('shelf.exportedOn', { date }),
        page: (page) => t('artifacts.pageLabel', { page }),
      };

      const markdown = buildArtifactsMarkdown(data, labels);
      const saved = downloadTextFile(markdown, buildExportFilename());
      setExportNotice(
        saved
          ? { ok: true, text: t('shelf.exportDone', { count }) }
          : { ok: false, text: t('shelf.exportFailed') },
      );
    } catch {
      setExportNotice({ ok: false, text: t('shelf.exportFailed') });
    } finally {
      setExporting(false);
    }
  };

  const books = t('shelf.bookCount', {
    count: bookCount,
    books: t(bookCount === 1 ? 'shelf.bookSingular' : 'shelf.bookPlural'),
  });
  const hasNumbers =
    info !== null &&
    info.supported &&
    typeof info.usage === 'number' &&
    typeof info.quota === 'number';
  const ratio =
    info !== null && hasNumbers && info.quota ? Math.min(1, (info.usage ?? 0) / info.quota) : 0;

  let usageLine = t('shelf.storageInBrowser', { books });
  if (info === null) {
    usageLine = t('shelf.storageChecking');
  } else if (hasNumbers) {
    usageLine = t('shelf.storageUsedOf', {
      books,
      used: formatBytes(info.usage),
      quota: formatBytes(info.quota),
    });
  } else if (info.supported && typeof info.usage === 'number') {
    usageLine = t('shelf.storageUsed', { books, used: formatBytes(info.usage) });
  } else if (!info.supported) {
    usageLine = t('shelf.storageNoUsage', { books });
  }

  return (
    <section className="lib-storage" aria-label={t('shelf.storageLabel')}>
      <div className="lib-storage__row">
        <p className="lib-storage__usage">
          {failed ? t('shelf.storageUnavailable', { books }) : usageLine}
        </p>

        <div className="lib-storage__actions">
          <button
            type="button"
            className="lib-btn lib-btn--small"
            onClick={() => void exportArtifacts()}
            disabled={exporting}
            title={t('shelf.exportHint')}
          >
            {exporting ? t('shelf.exporting') : t('shelf.exportArtifacts')}
          </button>

          {info !== null && info.canPersist && info.persisted !== true ? (
            <button
              type="button"
              className="lib-btn lib-btn--small"
              onClick={() => void askPersistence()}
              disabled={asking}
            >
              {asking ? t('shelf.storageAsking') : t('shelf.storageMakePersistent')}
            </button>
          ) : null}
        </div>
      </div>

      {info?.persisted === true ? (
        <p className="lib-storage__state">{t('shelf.storagePersistent')}</p>
      ) : null}

      {exportNotice ? (
        <p
          className={`lib-storage__state${exportNotice.ok ? '' : ' lib-storage__state--error'}`}
          role="status"
        >
          {exportNotice.text}
        </p>
      ) : null}

      {hasNumbers ? (
        <div className="lib-meter lib-storage__meter" aria-hidden="true">
          <span className="lib-meter__fill" style={{ width: `${Math.round(ratio * 100)}%` }} />
        </div>
      ) : null}

      {persistKey ? <p className="lib-storage__state">{t(persistKey)}</p> : null}

      <p className="lib-storage__note">{t('shelf.storageIosNote')}</p>
    </section>
  );
}
