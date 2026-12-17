import { useProductPhoto } from '../../offline/useProductPhoto';

export default function ProductPhoto({ code, photoPath, photoUpdatedAt, thumbnail = false, ...props }) {
  const url = useProductPhoto(code, photoPath, photoUpdatedAt, thumbnail);
  const fallback = `${import.meta.env.BASE_URL}placeholder.webp`;
  return <img {...props} src={url || fallback} onError={(event) => {
    if (event.currentTarget.src !== new URL(fallback, window.location.href).href) event.currentTarget.src = fallback;
  }} />;
}
