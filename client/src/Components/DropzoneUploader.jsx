import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useListState } from '@mantine/hooks';
import { useMutation } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone-esm';
import { v4 as uuid } from 'uuid';

import uploadPhoto from '../upload-photo';

function DropzoneUploader ({ className, children, disabled, id, maxFiles, multiple, networkMode, onQueued, onRemoved, onUploaded, deferred = false, onSelected, onStatusChange }) {
  const [statuses, statusList] = useListState([]);
  const reportStatus = useEffectEvent(() => onStatusChange?.(statuses));
  useEffect(() => { reportStatus(); }, [statuses]);
  const [rejectedFiles, setRejectedFiles] = useState([]);
  const disabledRef = useRef(disabled);
  useEffect(() => { disabledRef.current = disabled; }, [disabled]);
  const active = useRef(false);
  const uploads = useRef(new Map());
  const previews = useRef(new Map());
  const mutation = useMutation({
    mutationFn: uploadPhoto,
    networkMode,
    retry: false,
  });

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      for (const controller of uploads.current.values()) controller.abort();
      for (const url of previews.current.values()) URL.revokeObjectURL(url);
      uploads.current.clear();
      previews.current.clear();
    };
  }, []);

  async function upload (status) {
    if (uploads.current.has(status.id)) return;
    const controller = new AbortController();
    uploads.current.set(status.id, controller);
    statusList.applyWhere(({ id }) => id === status.id, (entry) => ({ ...entry, status: 'uploading', error: null }));
    try {
      const filename = await mutation.mutateAsync({ file: status.file, signal: controller.signal });
      if (controller.signal.aborted || !uploads.current.has(status.id)) return;
      const completed = { ...status, filename, status: 'uploaded', error: null };
      onUploaded?.(completed);
      statusList.applyWhere(({ id }) => id === status.id, () => completed);
    } catch (error) {
      if (controller.signal.aborted || !uploads.current.has(status.id)) return;
      const failed = { ...status, status: 'error', error };
      statusList.applyWhere(({ id }) => id === status.id, () => failed);
    } finally {
      if (uploads.current.get(status.id) === controller) uploads.current.delete(status.id);
    }
  }

  function onDropAccepted (files) {
    if (!active.current || disabledRef.current) return;
    if (multiple && maxFiles > 0 && previews.current.size + files.length > maxFiles) {
      setRejectedFiles(files.map((file) => ({ file, errors: [{ message: 'Too many photos selected.' }] })));
      return;
    }
    setRejectedFiles([]);
    const next = files.map((file) => {
      const id = uuid();
      const preview = URL.createObjectURL(file);
      previews.current.set(id, preview);
      return { id, file: Object.assign(file, { preview }), status: deferred ? 'selected' : 'pending', filename: null };
    });
    onQueued?.(next);
    if (multiple) statusList.append(...next);
    else statusList.setState(next);
    if (deferred) onSelected?.(files[0]);
    else for (const status of next) upload(status);
  }

  function onRemove (status) {
    uploads.current.get(status.id)?.abort();
    uploads.current.delete(status.id);
    URL.revokeObjectURL(previews.current.get(status.id));
    previews.current.delete(status.id);
    statusList.filter(({ id }) => id !== status.id);
    onRemoved?.(status);
  }

  const { getRootProps, getInputProps } = useDropzone({
    id,
    multiple,
    maxFiles: multiple && maxFiles ? Math.max(1, maxFiles - statuses.length) : maxFiles ?? 0,
    maxSize: 10 * 1024 * 1024,
    accept: { 'image/jpeg': [], 'image/png': [], 'image/webp': [], 'image/gif': [] },
    onDropAccepted,
    onDropRejected: setRejectedFiles,
    disabled: disabled || (multiple ? maxFiles !== undefined && statuses.length >= maxFiles : statuses.length > 0),
  });

  return (
    <div className={className}>
      <div {...getRootProps()}>
        <input {...getInputProps()} />
        {children({ statuses, onRemove, onRetry: upload, rejectedFiles })}
      </div>
      {rejectedFiles.map(({ file, errors }) => <p role='alert' key={file.name}>{errors.map(({ message }) => message).join(', ')}</p>)}
    </div>
  );
}

export default DropzoneUploader;
