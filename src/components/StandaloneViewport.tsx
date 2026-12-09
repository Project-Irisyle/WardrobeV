import React, { useEffect, useState } from 'react';
import { PedViewport } from './LazyPedViewport';
import type { LayeredSelection } from './PedViewport';
import { ClothItem, PedGender } from '../types/cloth';
import { tauriInvoke } from '../lib/tauri';


export const StandaloneViewport: React.FC = () => {
  const [selectedGender, setSelectedGender] = useState<PedGender>('male');
  const [selectedItem, setSelectedItem] = useState<ClothItem | null>(null);
  const [selectedTextureIndex, setSelectedTextureIndex] = useState<number>(0);
  const [allItems, setAllItems] = useState<ClothItem[]>([]);
  const [layeredItems, setLayeredItems] = useState<Record<string, LayeredSelection>>({});

  useEffect(() => {
    const channel = new BroadcastChannel('opencloth_viewport_sync');

    channel.onmessage = (event) => {
      const data = event.data;
      if (!data) return;
      if (data.type === 'ITEM_SELECTED') {
        setSelectedItem(data.item);
        if (data.item?.gender && data.item.gender !== 'unknown') {
          setSelectedGender(data.item.gender);
        }
      } else if (data.type === 'GENDER_CHANGED') {
        setSelectedGender(data.gender);
        setSelectedItem((prev) => (prev && prev.gender !== data.gender ? null : prev));
      } else if (data.type === 'SYNC_STATE') {
        if (data.gender) setSelectedGender(data.gender);
        if (data.item !== undefined) setSelectedItem(data.item);
        if (typeof data.textureIndex === 'number') setSelectedTextureIndex(data.textureIndex);
        if (Array.isArray(data.allItems)) setAllItems(data.allItems);
        if (data.layeredItems && typeof data.layeredItems === 'object') setLayeredItems(data.layeredItems);
      }
    };

    // Request initial state from main window
    channel.postMessage({ type: 'REQUEST_SYNC' });

    const handleBeforeUnload = () => {
      channel.postMessage({ type: 'POPOUT_CLOSED' });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      channel.close();
    };
  }, []);

  const handleGenderChange = (gender: PedGender) => {
    setSelectedGender(gender);
    if (selectedItem && selectedItem.gender !== gender) {
      setSelectedItem(null);
    }
    const channel = new BroadcastChannel('opencloth_viewport_sync');
    channel.postMessage({ type: 'GENDER_CHANGED', gender });
    channel.close();
  };

  const handleLayeredItemsChange = (next: Record<string, LayeredSelection>) => {
    setLayeredItems(next);
    const channel = new BroadcastChannel('opencloth_viewport_sync');
    channel.postMessage({ type: 'LAYERS_CHANGED', layeredItems: next });
    channel.close();
  };

  // The project lives in the main window: ask it to set the preview file.
  const handleSetPreviewSource = (itemId: string, path: string | null) => {
    const channel = new BroadcastChannel('opencloth_viewport_sync');
    channel.postMessage({ type: 'SET_PREVIEW_SOURCE', itemId, path });
    channel.close();
  };

  const handleDockBack = async () => {
    const channel = new BroadcastChannel('opencloth_viewport_sync');
    channel.postMessage({ type: 'DOCK_BACK' });
    channel.close();
    try {
      await tauriInvoke('close_popout_viewport');
    } catch {
      window.close();
    }
  };

  return (
    <div className="w-screen h-screen bg-[#161619] overflow-hidden select-none">
      <PedViewport
        selectedItem={selectedItem}
        selectedTextureIndex={selectedTextureIndex}
        selectedGender={selectedGender}
        onGenderChange={handleGenderChange}
        isPoppedOut={true}
        isNativeWindow={true}
        onTogglePopOut={handleDockBack}
        onClose={handleDockBack}
        allItems={allItems}
        layeredItems={layeredItems}
        onLayeredItemsChange={handleLayeredItemsChange}
        onSetPreviewSource={handleSetPreviewSource}
      />
    </div>
  );
};
