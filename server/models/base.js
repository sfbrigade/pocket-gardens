import inflection from 'inflection';
import path from 'path';

import s3 from '#lib/s3.js';
import { validatePhotoUpload } from '#lib/photo-upload.js';
import { ValidationError } from '#lib/validation-error.js';

class Base {
  constructor (fields, data) {
    if (!data) {
      return null;
    }
    const changes = new Set();
    this.changes = changes;

    this.update = function (attributes) {
      for (const key in attributes) {
        if (Object.hasOwn(fields, key)) {
          this[key] = attributes[key];
        }
      }
    };

    return new Proxy(this, {
      has (target, property) {
        return Object.hasOwn(fields, property) || Reflect.has(target, property);
      },
      get (target, property, receiver) {
        // if the property is in the schema, return it from the data object
        if (Object.hasOwn(fields, property)) {
          return data[property];
        }
        // otherwise, dispatch it to the target with the proxy as this
        const { get, value } =
          Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(target),
            property
          ) ?? {};
        // handle property accessor
        if (get) {
          return get.call(receiver);
        }
        // handle function
        if (value) {
          return value.bind(receiver);
        }
        // otherwise, return value directly off of target
        return target[property];
      },
      set (target, property, value, receiver) {
        // if the property is in the schema, set it in the data object
        if (Object.hasOwn(fields, property)) {
          if (data[property] !== value) {
            changes.add(property);
          }
          data[property] = value;
          return true;
        }
        // otherwise, set on target with proxy as this
        const descriptor =
          Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(target),
            property
          ) ?? {};
        const { set } = descriptor;
        if (set) {
          set.call(receiver, value);
          return true;
        }
        target[property] = value;
        return true;
      },
    });
  }

  get __CLASSNAME__ () {
    return this.constructor.name;
  }

  getAssetDirPath (attribute) {
    return `${inflection.tableize(this.__CLASSNAME__)}/${this.id}/${attribute}`;
  }

  getAssetUrl (attribute) {
    const assetDirPath = this.getAssetDirPath(attribute);
    const file = this[attribute];
    if (file) {
      return path.resolve('/api/assets/', assetDirPath, file);
    }
    return null;
  }

  async getAsset (attribute) {
    const assetDirPath = this.getAssetDirPath(attribute);
    let filePath = this[attribute];
    if (!filePath) {
      return null;
    }
    filePath = path.join(assetDirPath, filePath);
    filePath = await s3.getObject(filePath);
    return filePath;
  }

  setAsset (attribute, newValue, { retainUpload = false, onCopyTarget, onRemoveTarget } = {}) {
    const value = this[attribute];
    if (value === newValue) {
      return;
    }
    this[attribute] = newValue;
    return async (callback) => {
      const assetDirPath = this.getAssetDirPath(attribute);
      let prevPath;
      let newPath;
      const field = attribute === 'picture' ? 'picture' : this.__CLASSNAME__ === 'PlotPhoto' ? 'Photos' : 'photos';
      const sourceETag = newValue ? await validatePhotoUpload(newValue, field) : undefined;
      if (value) prevPath = path.join(assetDirPath, value);
      if (newValue) {
        newPath = path.join(assetDirPath, newValue);
        onCopyTarget?.(newPath);
        try {
          await s3.copyObject(path.join(process.env.AWS_S3_BUCKET, '_uploads', newValue), newPath, sourceETag);
        } catch (error) {
          if (error.$metadata?.httpStatusCode === 412) throw new ValidationError(field, 'The photo changed while saving. Reattach it and try again.');
          throw error;
        }
        if (!retainUpload) await s3.deleteObject(path.join('_uploads', newValue));
      }
      // Keep the previous picture if validation or the conditional copy fails.
      if (prevPath) {
        if (onRemoveTarget) onRemoveTarget(prevPath);
        else await s3.deleteObject(prevPath);
      }
      if (callback) {
        await callback(this.id, prevPath, newPath);
      }
    };
  }
}
export default Base;
