import { useEffect, useState } from 'react';
import { getPhotoPublicUrl } from '../../db/supabaseRest';
import { getDatabaseFolder } from './fileDatabase';
import { isBrowserOnline } from './offlineDB';
import { PHOTO_CACHE_NAME } from './photoCache';

export function useProductPhoto(code, photoPath, updatedAt, thumbnail = false) {
  const publicUrl = photoPath ? getPhotoPublicUrl(thumbnail ? photoPath.replace(/[^/]+$/, 'thumb.webp') : photoPath, updatedAt) : null;
  const [url, setUrl] = useState(null);

  useEffect(() => {
    let active = true;
    let objectUrl;
    if (!publicUrl) {
      setUrl(null);
      return () => { active = false; };
    }
    setUrl(null);
    (async () => {
      if ('caches' in window) {
        const response = await (await caches.open(PHOTO_CACHE_NAME)).match(publicUrl, { ignoreVary: true });
        if (response) objectUrl = URL.createObjectURL(await response.blob());
      }
      if (objectUrl) {
        if (active) setUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
        return;
      }
      try {
        const folder = await getDatabaseFolder();
        if (folder) {
          const photos = await folder.getDirectoryHandle('photos');
          const name = `${String(code).replace(/[^a-zA-Z0-9_-]/g, '_')}${thumbnail ? '_thumb' : ''}.webp`;
          const file = await (await photos.getFileHandle(name)).getFile();
          objectUrl = URL.createObjectURL(file);
        }
      } catch { /* Mobile browsers use Cache Storage instead. */ }
      if (active) setUrl(objectUrl || (isBrowserOnline() ? publicUrl : null));
      else if (objectUrl) URL.revokeObjectURL(objectUrl);
    })().catch(() => { if (active) setUrl(isBrowserOnline() ? publicUrl : null); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [code, publicUrl, thumbnail]);

  return url;
}
