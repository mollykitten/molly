The media cache in the Flutter client (`lib/core/cache/media_bytes_cache.dart`, with the warm-up in `lib/core/cache/media_prefetcher.dart`) remembers URLs that failed to load and does not retry them for `kMediaFailureTtl` (10 minutes), so scrolling lists do not hammer the network. The flag icons come from a host that can be unreachable until the VPN is connected. Today a plain network failure blocks that URL for the full 10 minutes, so after connecting the flags stay missing, and the prefetcher skips them too.

Split failures into two kinds:

- Bad file: the downloaded bytes fail validation even after the evict-and-retry, or the image failed to render and was discarded. This keeps the 10-minute pause (`kMediaFailureTtl`), both for showing and for warm-up. Loading such a URL during the pause throws a new exception `MediaBadFileException`, which extends `MediaUnavailableException`.
- Unreachable: any other failure (network or source error, file missing). The pause is short: a new constant `kMediaUnreachableTtl` of 20 seconds. Inside that window `load` throws `MediaUnavailableException` without touching disk or network, as it does now; once the window has passed it is a normal attempt.

API changes in `MediaBytesCache`:

- `load(String url, {bool retryUnreachable = false})`: with `true` it ignores the short pause that follows an unreachable failure. The bad-file pause always applies.
- `isBadFile(String url)`: true while the URL is within its bad-file pause. `isFailing(url)` keeps meaning "any recent failure".

`MediaPrefetcher.warm` must skip only bad-file URLs (a network failure never stops a warm-up; refreshing the server list is a legitimate reason to try again) and must load with `retryUnreachable: true`.

Update the existing tests that assumed one pause for every failure, add tests for the new behaviour, and run `test/core/cache` and `test/core/widgets/cached_media_image_test.dart` before you finish.
