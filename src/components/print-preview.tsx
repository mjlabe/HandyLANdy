import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { loadPrintPreview } from '@/printer/preview-source';
import type { PrinterProfile, PrinterStatus } from '@/printer/types';
import { PrinterArt } from './printer-art';

export function PrintPreview({
  profile,
  accessCode,
  status,
  enabled,
}: {
  profile: PrinterProfile;
  accessCode?: string;
  status: PrinterStatus;
  enabled: boolean;
}) {
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState<{ request: object; uri: string }>();
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const { jobName, jobId, gcodeFile } = status;
  const request = useMemo(
    () => ({ profile, accessCode, jobName, jobId, gcodeFile, enabled, focused }),
    [profile, accessCode, jobName, jobId, gcodeFile, enabled, focused],
  );
  useEffect(() => {
    if (!enabled || !focused || !accessCode) return;
    const attempt = new AbortController();
    void loadPrintPreview(profile, accessCode, { jobName, jobId, gcodeFile }, attempt.signal)
      .then((image) => {
        if (!attempt.signal.aborted && image) setPreview({ request, uri: image });
      })
      .catch(() => {
        // Retain the original printer artwork if the thumbnail cannot be loaded.
        if (!attempt.signal.aborted) setPreview(undefined);
      });
    return () => attempt.abort();
  }, [profile, accessCode, jobName, jobId, gcodeFile, enabled, focused, request]);
  const uri = preview?.request === request ? preview.uri : undefined;
  if (!uri || !enabled || !focused) return <PrinterArt size={48} />;
  return (
    <Image
      source={{ uri }}
      accessibilityLabel="Preview of the current print"
      contentFit="contain"
      cachePolicy="none"
      style={{ width: 48 * 1.43, height: 48 }}
      onError={() => setPreview(undefined)}
    />
  );
}
