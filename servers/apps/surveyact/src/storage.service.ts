import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly sb: SupabaseClient;

  constructor() {
    const url = process.env.SUPABASE_URL!;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    if (!url || !key) {
      throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diset');
    }
    this.sb = createClient(url, key, { auth: { persistSession: false } });
  }

  private toObjectPath(
    bucket: string,
    pathOrUrl?: string | null,
  ): string | null {
    if (!pathOrUrl) return null;
    if (!pathOrUrl.startsWith('http')) {
      return pathOrUrl.replace(`${bucket}/`, '');
    }
    try {
      const u = new URL(pathOrUrl);
      const marker = '/storage/v1/object/';
      const i = u.pathname.indexOf(marker);
      if (i === -1) return null;
      const tail = u.pathname.slice(i + marker.length);
      const parts = tail.split('/');
      if (parts.length < 3) return null;
      const bucketInUrl = parts[1];
      if (bucketInUrl !== bucket) return null;
      return parts.slice(2).join('/');
    } catch {
      return null;
    }
  }

  async removeActivityDocuments(
    id: string,
    letters: (string | null)[],
    spjs: (string | null)[],
  ) {
    const groups = [
      {
        bucket: process.env.SUPABASE_JL_BUCKET || 'jobletter-docs',
        prefix: 'jobletter',
        files: letters,
      },
      {
        bucket: process.env.SUPABASE_SPJ_BUCKET || 'spj-docs',
        prefix: 'spj',
        files: spjs,
      },
    ].map(({ bucket, prefix, files }) => {
      const paths = new Set<string>();
      for (const file of files) {
        if (!file) continue;
        if (
          /^https?:\/\//i.test(file) &&
          new URL(file).origin !== new URL(process.env.SUPABASE_URL!).origin
        )
          continue;
        const key = this.toObjectPath(bucket, file.split('?')[0]);
        if (
          !key ||
          !key.startsWith(prefix + '/' + id + '/') ||
          !/^[\w.-]+\/[\w.-]+$/.test(
            key.slice(prefix.length + id.length + 2),
          ) ||
          key.split('/').some((p) => p === '.' || p === '..')
        )
          throw new BadRequestException(
            'Lokasi dokumen tidak sesuai kegiatan. Periksa berkas sebelum menghapus.',
          );
        paths.add(key);
      }
      return { bucket, keys: Array.from(paths) };
    });
    try {
      for (const { bucket, keys } of groups) {
        if (!keys.length) continue;
        const store = this.sb.storage.from(bucket);
        for (let i = 0; i < keys.length; i += 100) {
          const batch = keys.slice(i, i + 100);
          const { data, error } = await store.remove(batch);
          if (error) throw error;
          const removed = new Set(data?.map((row) => row.name));
          for (const key of batch) {
            if (removed.has(key)) continue;
            // An earlier attempt may already have deleted this file.
            const slash = key.lastIndexOf('/');
            const name = key.slice(slash + 1);
            const result = await store.list(key.slice(0, slash), {
              search: name,
              limit: 1,
            });
            if (result.error || !result.data || result.data.length)
              throw new Error('Berkas belum terhapus.');
          }
        }
      }
    } catch (error) {
      this.logger.warn(
        'Penghapusan dokumen kegiatan terhenti: ' + String(error),
      );
      throw new BadRequestException(
        'Pembersihan dokumen di Storage gagal. Data kegiatan dipertahankan. Sebagian berkas mungkin sudah terhapus. Periksa penyimpanan dan coba lagi.',
      );
    }
  }

  async removeMany(
    bucket: string,
    pathsOrUrls: Array<string | null | undefined>,
  ) {
    const list = (pathsOrUrls || [])
      .map((x) => this.toObjectPath(bucket, x || undefined))
      .filter((p): p is string => !!p);

    if (list.length === 0) return;

    const { error } = await this.sb.storage.from(bucket).remove(list);
    if (error) {
      this.logger.warn(`Supabase remove warning (${bucket}): ${error.message}`);
    }
  }

  async removeSpjFiles(pathsOrUrls: Array<string | null | undefined>) {
    const bucket = process.env.SUPABASE_SPJ_BUCKET || 'spj-docs';
    return this.removeMany(bucket, pathsOrUrls);
  }

  async removeJobLetterFiles(pathsOrUrls: Array<string | null | undefined>) {
    const bucket = process.env.SUPABASE_JL_BUCKET || 'jobletter-docs';
    return this.removeMany(bucket, pathsOrUrls);
  }

  async removeSampleFiles(pathsOrUrls: Array<string | null | undefined>) {
    const bucket = process.env.SUPABASE_SAMPLE_BUCKET || 'sample-photos';
    return this.removeMany(bucket, pathsOrUrls);
  }
}
