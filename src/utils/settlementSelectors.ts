import {
  ALL_POSTS,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  FinMappingMode,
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
      values?.some((value) => value.replace(/\D/g, '').length >= 2)
    );
  });
}

export function resolveEffectivePosts(
  hasAnyRegionData: boolean,
  regions: Partial<Record<RegionId, RegionCycleColumn>>,
  session: SessionId,
  postOverrides: Partial<Record<PostId, ChannelReferenceCodes>>,
  legacyPostsFallback: ChannelMatrixMap | null,
  finMappingMode: FinMappingMode = 'STATION_G8_G7'
): ChannelMatrixMap {
  if (hasAnyRegionData) {
    return derivePostsFromRegions(regions, session, postOverrides, finMappingMode);
  }
  if (legacyPostsFallback) {
    const merged = { ...legacyPostsFallback };
    if (session === 'EV_1830') {
      merged['ហូ'] = { twoDigit: '', threeDigit: '' };
      merged.F = { twoDigit: '', threeDigit: '' };
      merged.I = { twoDigit: '', threeDigit: '' };
      merged.N = { twoDigit: '', threeDigit: '' };
    }
    for (const post of ALL_POSTS) {
      if (session === 'EV_1830' && (post === 'ហូ' || post === 'F' || post === 'I' || post === 'N')) {
        continue;
      }
      if (postOverrides[post]) {
        merged[post] = postOverrides[post]!;
      }
    }
    return merged;
  }
  return derivePostsFromRegions(regions, session, postOverrides, finMappingMode);
}
