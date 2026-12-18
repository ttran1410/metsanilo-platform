import { useEffect, useState } from "react";
import type { CustomerProfile } from "../types/customer-profile";
import { createCustomerProfileLoader, type CustomerProfileLoader } from "./customer-profile-loader";

/**
 * Keeps the displayed profile tied to `selectedId`: whichever customer is
 * selected owns the profile, and a response for any other customer is dropped.
 */
export function useCustomerProfileQuery({ selectedId, onSelect, onShowDetail, onError, onProfileLoaded }: {
  selectedId: string;
  onSelect: (id: string) => void;
  onShowDetail: () => void;
  onError: (message: string) => void;
  onProfileLoaded?: (profile: CustomerProfile) => void;
}) {
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  // One loader per mounted workspace; it reports through the latest callbacks (set below).
  const [loader] = useState<CustomerProfileLoader>(() => createCustomerProfileLoader({ onLoading: setLoadingId, onProfile: setProfile, onError: () => undefined }));

  useEffect(() => {
    loader.setEvents({
      onLoading: setLoadingId,
      onProfile: (loaded) => {
        setProfile(loaded);
        onProfileLoaded?.(loaded);
      },
      onError,
    });
  }, [loader, onError, onProfileLoaded]);

  useEffect(() => {
    if (!selectedId) loader.clear();
    else void loader.ensure(selectedId);
  }, [loader, selectedId]);
  useEffect(() => () => loader.dispose(), [loader]);

  function loadProfile(id: string, showDetail = true) {
    onSelect(id);
    if (showDetail) onShowDetail();
    return loader.load(id);
  }

  const visibleProfile = profile && profile.customer.id === selectedId ? profile : null;
  return {
    profile: visibleProfile,
    loadingProfile: selectedId !== "" && loadingId === selectedId,
    loadProfile,
    reloadProfile: () => loader.reload(),
  };
}
