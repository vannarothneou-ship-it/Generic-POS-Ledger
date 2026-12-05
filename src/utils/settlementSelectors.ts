import {
  ALL_POSTS,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
} from '../types/pos';
import { derivePostsFromRegions } from './settlementEngine';

export function hasRegionReferenceData(
  regionIds: RegionId[],
  regions: Partial<Record<RegionId, RegionCycleColumn>>
): boolean {
  return regionIds.some((regionId) => {
    const column = regions[regionId];
    if (!column) return false;
    return Object.values(column.tiers).some((values) =>
      values?.some((value) => value.replace(/\\D/g, '').length >= 2)
    );
  });
}

export function resolveEffectivePosts(
  hasAnyRegionData: boolean,
  regions: Partial<Record<RegionId, RegionCycleColumn>>,
  session: SessionId,
  postOverrides: Partial<Record<PostId, ChannelReferenceCodes>>,
  legacyPostsFallback: ChannelMatrixMap | null
): ChannelMatrixMap {
  if (hasAnyRegionData) {
    return derivePostsFromRegions(regions, session, postOverrides);
  }
  if (legacyPostsFallback) {
    const merged = { ...legacyPostsFallback };
    for (const post of ALL_POSTS) {
      if (postOverrides[post]) {
        merged[post] = postOverrides[post]!;
      }
    }
    return merged;
  }
  return derivePostsFromRegions(regions, session, postOverrides);
}
