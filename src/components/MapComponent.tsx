import React, { useEffect, useRef } from 'react';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { format } from 'date-fns';
import L from 'leaflet';

interface MapComponentProps {
  center: [number, number];
  zoom: number;
  currentDate: Date;
  onBoundsChange: (bounds: L.LatLngBounds, zoom: number) => void;
  showBorders?: boolean;
  showLabels?: boolean;
}

const MapEvents = ({ onBoundsChange }: { onBoundsChange: (bounds: L.LatLngBounds, zoom: number) => void }) => {
  const map = useMapEvents({
    moveend: () => {
      onBoundsChange(map.getBounds(), map.getZoom());
    },
    zoomend: () => {
      onBoundsChange(map.getBounds(), map.getZoom());
    }
  });

  useEffect(() => {
    // Initial bounds
    onBoundsChange(map.getBounds(), map.getZoom());
  }, [map, onBoundsChange]);

  return null;
};

const MapUpdater = ({ center, zoom }: { center: [number, number]; zoom: number }) => {
  const map = useMap();
  useEffect(() => {
    map.setView(center, zoom);
  }, [center, zoom, map]);
  return null;
};

export const MapComponent: React.FC<MapComponentProps> = ({ center, zoom, currentDate, onBoundsChange, showBorders = true, showLabels = true }) => {
  const timeString = format(currentDate, 'yyyy-MM-dd');
  
  return (
    <MapContainer 
      center={center} 
      zoom={zoom} 
      style={{ height: '100%', width: '100%', background: '#000' }}
      zoomControl={false}
      maxZoom={18}
    >
      <MapUpdater center={center} zoom={zoom} />
      <MapEvents onBoundsChange={onBoundsChange} />
      
      {/* Base layer - High-Res Satellite Imagery for context when zoomed in past NASA's native resolution */}
      <TileLayer
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        attribution='Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
        maxZoom={18}
      />

      {/* NASA GIBS VIIRS SNPP True Color */}
      <TileLayer
        key={timeString} // Force re-render when date changes
        url={`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${timeString}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`}
        attribution="NASA EOSDIS GIBS"
        maxNativeZoom={9}
        maxZoom={18}
        opacity={1}
        crossOrigin="anonymous"
      />
      
      {/* Coastlines/Borders overlay for better context */}
      {showBorders && (
        <TileLayer
          url="https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Reference_Features_15m/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.png"
          maxNativeZoom={9}
          maxZoom={18}
          opacity={0.5}
          crossOrigin="anonymous"
        />
      )}

      {/* City Labels overlay */}
      {showLabels && (
        <TileLayer
          url="https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}"
          maxZoom={18}
          opacity={1.0}
          crossOrigin="anonymous"
        />
      )}
    </MapContainer>
  );
};
