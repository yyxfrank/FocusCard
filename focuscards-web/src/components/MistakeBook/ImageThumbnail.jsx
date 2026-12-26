import { useEffect, useRef } from 'react';

export default function ImageThumbnail({ blob, alt = '' }) {
  const image = useRef(null);
  useEffect(() => {
    const element = image.current;
    const url = URL.createObjectURL(blob);
    element.src = url;
    return () => {
      element.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [blob]);
  return <img ref={image} alt={alt} className="h-20 w-28 rounded bg-gray-100 object-contain dark:bg-gray-900" />;
}
