import React, { useState, useRef, useEffect } from 'react';
import { MapComponent } from './components/MapComponent';
import { Play, Square, Download, Search, Settings, Info, Map as MapIcon, Calendar, Video, Loader2, Archive, Eye, EyeOff } from 'lucide-react';
import { format, addDays, differenceInDays, parseISO } from 'date-fns';
import JSZip from 'jszip';

import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

// Helper to delay execution
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Helper to load images with CORS using fetch and createImageBitmap
// This works much better in background tabs than new Image()
const loadTileBitmap = async (url: string, retries = 3): Promise<ImageBitmap | null> => {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, { mode: 'cors' });
      if (!response.ok) {
        if (response.status === 404 || response.status === 400) return null;
        throw new Error(`HTTP ${response.status}`);
      }
      const blob = await response.blob();
      return await createImageBitmap(blob);
    } catch (e) {
      if (i === retries - 1) return null;
      await delay(500 * (i + 1));
    }
  }
  return null;
};

export default function App() {
  const [location, setLocation] = useState({ lat: 37.7749, lng: -122.4194, name: 'San Francisco, CA' });
  const [searchQuery, setSearchQuery] = useState('San Francisco, CA');
  const [zoom, setZoom] = useState(8);
  
  const [startDate, setStartDate] = useState(format(addDays(new Date(), -32), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(addDays(new Date(), -2), 'yyyy-MM-dd'));
  const [intervalDays, setIntervalDays] = useState(1);
  const [fps, setFps] = useState(10);
  
  const [resolution, setResolution] = useState<'native' | '720p' | '1080p' | '4k' | '8k' | '16k'>('native');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1' | '4:3' | 'custom'>('16:9');
  const [rotation, setRotation] = useState(0);
  const [cropScale, setCropScale] = useState(100);
  const [customWidth, setCustomWidth] = useState(800);
  const [customHeight, setCustomHeight] = useState(600);
  const [exportFormat, setExportFormat] = useState<'mp4' | 'sequence'>('mp4');
  const [showBorders, setShowBorders] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [colorEnhancement, setColorEnhancement] = useState(false);
  const [showUI, setShowUI] = useState(true);
  const [isUIMinimized, setIsUIMinimized] = useState(false);
  
  const [currentDate, setCurrentDate] = useState(parseISO(startDate));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  
  const mapRef = useRef<HTMLDivElement>(null);
  const playIntervalRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [windowSize, setWindowSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  
  useEffect(() => {
    const handleResize = () => setWindowSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const getCropDimensions = () => {
    if (aspectRatio === 'custom') {
      return { width: customWidth * (cropScale / 100), height: customHeight * (cropScale / 100) };
    }
    
    let aspectW = 16, aspectH = 9;
    if (aspectRatio === '9:16') { aspectW = 9; aspectH = 16; }
    else if (aspectRatio === '1:1') { aspectW = 1; aspectH = 1; }
    else if (aspectRatio === '4:3') { aspectW = 4; aspectH = 3; }
    
    const aspect = aspectW / aspectH;
    
    let targetW = windowSize.w * 0.8 * (cropScale / 100);
    let targetH = windowSize.h * 0.8 * (cropScale / 100);
    
    if (targetW / targetH > aspect) {
      targetW = targetH * aspect;
    } else {
      targetH = targetW / aspect;
    }
    
    return { width: targetW, height: targetH };
  };

  const crop = getCropDimensions();

  const getNativeOutputSize = () => {
    const scale = Math.pow(2, 9 - zoom);
    const width = Math.round(crop.width * scale);
    const height = Math.round(crop.height * scale);
    return `${width}x${height}`;
  };

  // Handle Search
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery) return;
    
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(searchQuery)}`);
      const data = await res.json();
      if (data && data.length > 0) {
        setLocation({
          lat: parseFloat(data[0].lat),
          lng: parseFloat(data[0].lon),
          name: data[0].display_name.split(',')[0]
        });
      } else {
        alert('Location not found');
      }
    } catch (error) {
      console.error('Search error:', error);
      alert('Error searching for location');
    }
  };

  // Playback logic
  useEffect(() => {
    if (isPlaying) {
      playIntervalRef.current = window.setInterval(() => {
        setCurrentDate(prev => {
          const next = addDays(prev, intervalDays);
          if (next > parseISO(endDate)) {
            setIsPlaying(false);
            return parseISO(startDate);
          }
          return next;
        });
      }, 1000 / fps);
    } else if (playIntervalRef.current) {
      clearInterval(playIntervalRef.current);
    }
    
    return () => {
      if (playIntervalRef.current) clearInterval(playIntervalRef.current);
    };
  }, [isPlaying, endDate, startDate, intervalDays, fps]);

  // Generate Video Logic
  const generateVideo = async () => {
    setIsGenerating(true);
    setProgress(0);
    setIsPlaying(false);
    
    const start = parseISO(startDate);
    const end = parseISO(endDate);
    
    const frameDates: Date[] = [];
    let curr = start;
    while (curr <= end) {
      frameDates.push(curr);
      curr = addDays(curr, intervalDays);
    }
    const totalFrames = frameDates.length;
    
    if (totalFrames === 0) {
      alert('Date range is too small for the selected interval.');
      setIsGenerating(false);
      return;
    }
    
    const canvas = canvasRef.current || document.createElement('canvas');
    
    // Determine base height based on resolution
    if (resolution === 'native') {
      const scale = Math.pow(2, 9 - zoom);
      canvas.width = Math.round(crop.width * scale);
      canvas.height = Math.round(crop.height * scale);
    } else {
      let baseHeight = 1080;
      switch (resolution) {
        case '720p': baseHeight = 720; break;
        case '1080p': baseHeight = 1080; break;
        case '4k': baseHeight = 2160; break;
        case '8k': baseHeight = 4320; break;
        case '16k': baseHeight = 8640; break;
      }
      
      // Calculate width based on aspect ratio
      if (aspectRatio === 'custom') {
        const aspect = crop.width / crop.height;
        canvas.width = Math.round(baseHeight * aspect);
        canvas.height = baseHeight;
      } else {
        switch (aspectRatio) {
          case '16:9':
            canvas.width = Math.round((baseHeight * 16) / 9);
            canvas.height = baseHeight;
            break;
          case '9:16':
            canvas.width = baseHeight;
            canvas.height = Math.round((baseHeight * 16) / 9);
            break;
          case '1:1':
            canvas.width = baseHeight;
            canvas.height = baseHeight;
            break;
          case '4:3':
            canvas.width = Math.round((baseHeight * 4) / 3);
            canvas.height = baseHeight;
            break;
        }
      }
    }
    
    // Ensure dimensions are even numbers (required by encoders)
    canvas.width = canvas.width % 2 === 0 ? canvas.width : canvas.width + 1;
    canvas.height = canvas.height % 2 === 0 ? canvas.height : canvas.height + 1;
    
    // willReadFrequently: true is CRITICAL to prevent "Can't readback frame textures" error
    // on large hardware-accelerated canvases (4K, 8K, 16K) when passing to VideoEncoder.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      alert('Canvas not supported');
      setIsGenerating(false);
      return;
    }

    let muxer: Muxer<ArrayBufferTarget> | null = null;
    let videoEncoder: VideoEncoder | null = null;
    let dirHandle: any = null;
    let hasError = false;
    
    if (exportFormat === 'mp4') {
      const pixels = canvas.width * canvas.height;
      let muxerCodec: 'avc' | 'vp9' = pixels > 4000 * 2000 ? 'vp9' : 'avc';
      
      let encoderCodecStr = 'avc1.4D002A'; // H.264 Main Profile, Level 4.2
      if (pixels > 2560 * 1440) encoderCodecStr = 'avc1.640033'; // H.264 High Profile, Level 5.1
      if (pixels > 4096 * 2160) encoderCodecStr = 'vp09.00.60.08'; // VP9 Level 6.0
      if (pixels > 7680 * 4320) encoderCodecStr = 'vp09.00.62.08'; // VP9 Level 6.2

      let bitrate = 8_000_000;
      if (pixels > 2560 * 1440) bitrate = 30_000_000;
      if (pixels > 4096 * 2160) bitrate = 80_000_000;
      if (pixels > 7680 * 4320) bitrate = 200_000_000;

      const config: VideoEncoderConfig = {
        codec: encoderCodecStr,
        width: canvas.width,
        height: canvas.height,
        bitrate: bitrate,
        framerate: fps,
      };

      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (!support.supported) {
          console.warn(`Codec ${config.codec} not supported for ${canvas.width}x${canvas.height}. Trying fallback...`);
          config.codec = 'vp09.00.50.08'; // Fallback to VP9
          const supportVp9 = await VideoEncoder.isConfigSupported(config);
          if (supportVp9.supported) {
            muxerCodec = 'vp9';
          } else {
            config.codec = 'avc1.42E01F'; // Basic H264 fallback
            const supportBasic = await VideoEncoder.isConfigSupported(config);
            if (supportBasic.supported) {
              muxerCodec = 'avc';
            } else {
              alert(`Your device/browser does not support video encoding at ${canvas.width}x${canvas.height}. Please select a lower resolution or use ZIP (Image Sequence) export.`);
              setIsGenerating(false);
              return;
            }
          }
        }

        muxer = new Muxer({
          target: new ArrayBufferTarget(),
          video: {
            codec: muxerCodec,
            width: canvas.width,
            height: canvas.height
          },
          fastStart: 'in-memory'
        });

        videoEncoder = new VideoEncoder({
          output: (chunk, meta) => muxer!.addVideoChunk(chunk, meta),
          error: e => {
            console.error('VideoEncoder error:', e);
            alert(`Error encoding video: ${e.message}. Your device might not support this resolution. Try exporting as ZIP (Image Sequence).`);
            setIsGenerating(false);
            hasError = true;
          }
        });

        videoEncoder.configure(config);
      } catch (e) {
        console.error('WebCodecs not supported or failed to initialize:', e);
        alert('Video encoding is not supported in this browser or for this resolution. Try exporting as Image Sequence (ZIP/Folder).');
        setIsGenerating(false);
        return;
      }
    }
    let useDirectoryPicker = false;
    let zip: JSZip | null = null;
    if (exportFormat === 'sequence') {
      try {
        if (typeof window !== 'undefined' && 'showDirectoryPicker' in window) {
          dirHandle = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
          useDirectoryPicker = true;
        } else {
          console.warn("Directory picker not supported, falling back to ZIP download.");
          zip = new JSZip();
        }
      } catch (err) {
        console.error('Directory picker cancelled or failed:', err);
        setIsGenerating(false);
        return;
      }
    }
    
    // The crop guide represents the exact geographic area we want to capture.
    // We map the crop guide's width to the canvas's width.
    const resMultiplier = canvas.width / crop.width;
    
    // Calculate the ideal zoom level to achieve the requested resolution without blurry upscaling
    const idealZoom = zoom + Math.log2(resMultiplier);
    const exportZoom = Math.min(Math.floor(idealZoom), 9); // Cap at 9 for MODIS
    
    const zoomScale = Math.pow(2, zoom - exportZoom);
    
    const tileScale = zoomScale * resMultiplier;
    const tileSize = 256 * tileScale;
    
    const n = Math.pow(2, exportZoom);
    const x = n * ((location.lng + 180) / 360);
    const latRad = location.lat * Math.PI / 180;
    const y = n * (1 - (Math.log(Math.tan(latRad) + 1/Math.cos(latRad)) / Math.PI)) / 2;

    const scaledCenterX = x * tileSize;
    const scaledCenterY = y * tileSize;

    const rotRad = (rotation * Math.PI) / 180;
    const boundW = canvas.width * Math.abs(Math.cos(rotRad)) + canvas.height * Math.abs(Math.sin(rotRad));
    const boundH = canvas.width * Math.abs(Math.sin(rotRad)) + canvas.height * Math.abs(Math.cos(rotRad));

    const startX = scaledCenterX - boundW / 2;
    const startY = scaledCenterY - boundH / 2;

    const minTileX = Math.floor(startX / tileSize);
    const maxTileX = Math.floor((startX + boundW) / tileSize);
    const minTileY = Math.floor(startY / tileSize);
    const maxTileY = Math.floor((startY + boundH) / tileSize);
    
    // Calculate actual zoom level tile coordinates for crisp labels
    const actualZoom = Math.min(Math.floor(idealZoom), 18);
    const actualN = Math.pow(2, actualZoom);
    const actualX = actualN * ((location.lng + 180) / 360);
    const actualY = actualN * (1 - (Math.log(Math.tan(latRad) + 1/Math.cos(latRad)) / Math.PI)) / 2;
    
    const labelTileScale = Math.pow(2, zoom - actualZoom) * resMultiplier;
    const labelTileSize = 256 * labelTileScale;
    
    const actualScaledCenterX = actualX * labelTileSize;
    const actualScaledCenterY = actualY * labelTileSize;
    
    const actualBoundW = canvas.width * Math.abs(Math.cos(rotRad)) + canvas.height * Math.abs(Math.sin(rotRad));
    const actualBoundH = canvas.width * Math.abs(Math.sin(rotRad)) + canvas.height * Math.abs(Math.cos(rotRad));

    const actualStartX = actualScaledCenterX - actualBoundW / 2;
    const actualStartY = actualScaledCenterY - actualBoundH / 2;
    
    const actualMinTileX = Math.floor(actualStartX / labelTileSize);
    const actualMaxTileX = Math.floor((actualStartX + actualBoundW) / labelTileSize);
    const actualMinTileY = Math.floor(actualStartY / labelTileSize);
    const actualMaxTileY = Math.floor((actualStartY + actualBoundH) / labelTileSize);
    
    // Helper to fetch tiles for a specific frame
    const fetchFrameTiles = async (date: Date) => {
      const timeString = format(date, 'yyyy-MM-dd');
      const baseTiles: {img: ImageBitmap, x: number, y: number, w: number, h: number}[] = [];
      const borderTiles: {img: ImageBitmap, x: number, y: number, w: number, h: number}[] = [];
      const labelTiles: {img: ImageBitmap, x: number, y: number, w: number, h: number}[] = [];
      
      const promises = [];
      
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        for (let tx = minTileX; tx <= maxTileX; tx++) {
          const wrapTx = ((tx % n) + n) % n;
          if (ty >= 0 && ty < n) {
            const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${timeString}/GoogleMapsCompatible_Level9/${exportZoom}/${ty}/${wrapTx}.jpg`;
            promises.push(
              loadTileBitmap(url).then(img => {
                if (img) baseTiles.push({img, x: tx * tileSize - scaledCenterX + canvas.width / 2, y: ty * tileSize - scaledCenterY + canvas.height / 2, w: tileSize, h: tileSize});
              })
            );
            
            if (showBorders) {
              const borderUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Reference_Features_15m/default/GoogleMapsCompatible_Level9/${exportZoom}/${ty}/${wrapTx}.png`;
              promises.push(
                loadTileBitmap(borderUrl).then(img => {
                  if (img) borderTiles.push({img, x: tx * tileSize - scaledCenterX + canvas.width / 2, y: ty * tileSize - scaledCenterY + canvas.height / 2, w: tileSize, h: tileSize});
                })
              );
            }
          }
        }
      }
      
      if (showLabels) {
        for (let ty = actualMinTileY; ty <= actualMaxTileY; ty++) {
          for (let tx = actualMinTileX; tx <= actualMaxTileX; tx++) {
            const wrapTx = ((tx % actualN) + actualN) % actualN;
            if (ty >= 0 && ty < actualN) {
              const labelUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${actualZoom}/${ty}/${wrapTx}`;
              promises.push(
                loadTileBitmap(labelUrl).then(img => {
                  if (img) labelTiles.push({img, x: tx * labelTileSize - actualScaledCenterX + canvas.width / 2, y: ty * labelTileSize - actualScaledCenterY + canvas.height / 2, w: labelTileSize, h: labelTileSize});
                })
              );
            }
          }
        }
      }
      
      await Promise.all(promises);
      return { baseTiles, borderTiles, labelTiles };
    };

    // Sliding window preloader
    // Reduced from 15 to 3 to prevent overwhelming the browser with concurrent connections,
    // especially at high resolutions (4K, 8K) which require many tiles per frame.
    const MAX_PRELOAD = 3;
    const preloadedFrames = new Map<number, Promise<any>>();
    let nextFetchIndex = 0;
    
    for (let i = 0; i < totalFrames; i++) {
      if (hasError) break;
      
      // Queue up frames to preload
      while (nextFetchIndex < totalFrames && nextFetchIndex < i + MAX_PRELOAD) {
        preloadedFrames.set(nextFetchIndex, fetchFrameTiles(frameDates[nextFetchIndex]));
        nextFetchIndex++;
      }
      
      const currentFrameDate = frameDates[i];
      setCurrentDate(currentFrameDate);
      
      try {
        const { baseTiles, borderTiles, labelTiles } = await preloadedFrames.get(i)!;
        preloadedFrames.delete(i);
        
        // Clear canvas
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        ctx.save();
        
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((-rotation * Math.PI) / 180);
        ctx.translate(-canvas.width / 2, -canvas.height / 2);

        if (colorEnhancement) {
          ctx.filter = 'contrast(1.15) saturate(1.2)';
        }
        
        // Draw in correct order and immediately close bitmaps to free memory
        baseTiles.forEach(t => { ctx.drawImage(t.img, t.x, t.y, t.w, t.h); t.img.close(); });
        
        ctx.filter = 'none';
        
        ctx.globalAlpha = 0.5;
        borderTiles.forEach(t => { ctx.drawImage(t.img, t.x, t.y, t.w, t.h); t.img.close(); });
        ctx.globalAlpha = 1.0;
        
        labelTiles.forEach(t => { ctx.drawImage(t.img, t.x, t.y, t.w, t.h); t.img.close(); });
        
        ctx.restore();
        
        // Draw overlays (Date, Location, Branding)
        // Scale overlay text based on resolution
        const scaleFactor = canvas.height / 1080;
        
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(40 * scaleFactor, 40 * scaleFactor, 400 * scaleFactor, 100 * scaleFactor);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${32 * scaleFactor}px Inter, sans-serif`;
        ctx.fillText(location.name, 60 * scaleFactor, 80 * scaleFactor);
        
        ctx.font = `${24 * scaleFactor}px Inter, sans-serif`;
        ctx.fillText(format(currentFrameDate, 'MMMM do, yyyy'), 60 * scaleFactor, 120 * scaleFactor);
        
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.font = `${18 * scaleFactor}px Inter, sans-serif`;
        ctx.fillText('NASA GIBS MODIS Terra', canvas.width - (250 * scaleFactor), canvas.height - (40 * scaleFactor));
        
        // Encode the frame or add to sequence
        if (exportFormat === 'mp4' && videoEncoder) {
          if (videoEncoder.state === 'configured') {
            const timestamp = (i * 1000000) / fps; // in microseconds
            const frame = new VideoFrame(canvas, { timestamp });
            
            // Wait if encoder queue is getting full to prevent hanging/crashing
            while (videoEncoder.encodeQueueSize > 15) {
              await delay(20);
            }
            
            videoEncoder.encode(frame, { keyFrame: i % 30 === 0 });
            frame.close();
          } else {
            console.error('VideoEncoder is not configured or closed, stopping generation.');
            hasError = true;
            break;
          }
        } else if (exportFormat === 'sequence') {
          // Convert canvas to blob and save to directory
          const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
          if (blob) {
            const frameNumber = String(i).padStart(5, '0');
            const fileName = `frame_${frameNumber}.jpg`;
            if (useDirectoryPicker && dirHandle) {
              const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
              const writable = await fileHandle.createWritable();
              await writable.write(blob);
              await writable.close();
            } else if (zip) {
              zip.file(fileName, blob);
            }
          }
        }
        
      } catch (err) {
        console.error('Error processing frame:', err);
      }
      
      setProgress(Math.round(((i + 1) / totalFrames) * 100));
    }
    
    if (!hasError) {
      try {
        setProgress(100);
        await delay(100); // Allow UI to update
        
        if (exportFormat === 'mp4' && videoEncoder && muxer) {
          if (videoEncoder.state === 'configured') {
            await videoEncoder.flush();
          }
          muxer.finalize();
          
          const buffer = muxer.target.buffer;
          const blob = new Blob([buffer], { type: 'video/mp4' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `timelapse-${location.name.replace(/\s+/g, '-')}-${startDate}-to-${endDate}.mp4`;
          a.click();
          URL.revokeObjectURL(url);
        } else if (exportFormat === 'sequence') {
          if (useDirectoryPicker) {
            alert('Image sequence successfully saved to the selected folder!');
          } else if (zip) {
            try {
              const content = await zip.generateAsync({ type: 'blob' });
              saveAs(content, `timelapse_${location.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}.zip`);
            } catch (err) {
              console.error("Error generating ZIP file:", err);
              alert("Failed to generate ZIP file.");
            }
          }
        }
      } catch (e) {
        console.error('Error finalizing export:', e);
        alert('Error finalizing export');
      }
    }
    
    setIsGenerating(false);
    setProgress(0);
    // Reset date
    setCurrentDate(start);
  };

  return (
    <div className="relative w-screen h-screen bg-black text-zinc-100 font-sans overflow-hidden">
      
      {/* Main Map Area - Full Bleed */}
      <div className="absolute inset-0 z-0">
        <MapComponent 
          center={[location.lat, location.lng]} 
          zoom={zoom} 
          currentDate={currentDate}
          onBoundsChange={(_, z) => setZoom(z)}
          showBorders={showBorders}
          showLabels={showLabels}
        />
      </div>

      {/* Crop Guide Overlay */}
      <div className="absolute inset-0 z-10 pointer-events-none flex items-center justify-center overflow-hidden">
        <div 
          className="relative border-2 border-emerald-500/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.7)] transition-all duration-300"
          style={{
            width: crop.width,
            height: crop.height,
            transform: `rotate(${rotation}deg)`
          }}
        >
          {/* Crosshair */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-6 h-6">
            <div className="absolute top-1/2 left-0 w-full h-[2px] bg-emerald-500/80 -translate-y-1/2"></div>
            <div className="absolute left-1/2 top-0 w-[2px] h-full bg-emerald-500/80 -translate-x-1/2"></div>
          </div>
          {/* Grid lines (rule of thirds) */}
          <div className="absolute top-1/3 left-0 w-full h-[1px] bg-emerald-500/30"></div>
          <div className="absolute top-2/3 left-0 w-full h-[1px] bg-emerald-500/30"></div>
          <div className="absolute left-1/3 top-0 w-[1px] h-full bg-emerald-500/30"></div>
          <div className="absolute left-2/3 top-0 w-[1px] h-full bg-emerald-500/30"></div>
          
          {/* Label */}
          <div className="absolute bottom-2 right-2 bg-black/60 text-emerald-400 text-[10px] px-2 py-1 rounded font-mono uppercase tracking-wider backdrop-blur-sm">
            Capture Area ({aspectRatio})
          </div>
        </div>
      </div>

      {/* Floating Control Panel */}
      <div className={`absolute top-6 left-6 w-80 bg-zinc-950/80 backdrop-blur-2xl border border-white/10 rounded-2xl shadow-2xl z-[1000] flex flex-col transition-all duration-300 ${showUI ? 'translate-x-0 opacity-100' : '-translate-x-[120%] opacity-0'} ${isUIMinimized ? 'max-h-[72px]' : 'max-h-[calc(100vh-3rem)]'}`}>
        <div 
          className="p-5 border-b border-white/5 flex justify-between items-center cursor-pointer hover:bg-white/5 transition-colors"
          onClick={() => setIsUIMinimized(!isUIMinimized)}
        >
          <div>
            <h1 className="text-xl font-bold flex items-center gap-2 text-white tracking-tight">
              <Video className="w-5 h-5 text-emerald-400" />
              SatLapse Pro
            </h1>
            <p className="text-[11px] text-zinc-400 mt-1 uppercase tracking-widest font-medium">High-Res Satellite Engine</p>
          </div>
          <button className="text-zinc-400 hover:text-white transition-colors p-1 rounded-md hover:bg-white/10">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform duration-300 ${isUIMinimized ? 'rotate-180' : ''}`}>
              <polyline points="18 15 12 9 6 15"></polyline>
            </svg>
          </button>
        </div>
        
        <div className={`flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar transition-opacity duration-300 ${isUIMinimized ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}>
          {/* Location Search */}
          <div className="space-y-3">
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest flex items-center gap-2">
              <MapIcon className="w-3 h-3" /> Location
            </label>
            <form onSubmit={handleSearch} className="flex gap-2">
              <input 
                type="text" 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="flex-1 bg-black/50 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500/50 focus:ring-1 focus:ring-emerald-500/50 transition-all placeholder:text-zinc-600"
                placeholder="City, Region, Lat/Lng..."
              />
              <button type="submit" className="bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg px-3 py-2 transition-colors">
                <Search className="w-4 h-4 text-zinc-300" />
              </button>
            </form>
          </div>

          {/* Timeframe */}
          <div className="space-y-4">
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest flex items-center gap-2">
              <Calendar className="w-3 h-3" /> Timeframe
            </label>
            
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Start</label>
                <input 
                  type="date" 
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-emerald-500/50 text-zinc-300"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">End</label>
                <input 
                  type="date" 
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:border-emerald-500/50 text-zinc-300"
                />
              </div>
            </div>
            
            <div className="space-y-2 pt-1">
              <div className="flex justify-between items-center">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Interval</label>
                <span className="text-xs text-emerald-400 font-mono bg-emerald-400/10 px-1.5 py-0.5 rounded">{intervalDays}d</span>
              </div>
              <input 
                type="range" 
                min="1" max="365" 
                value={intervalDays}
                onChange={(e) => setIntervalDays(parseInt(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-white/10 rounded-full appearance-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full"
              />
            </div>
          </div>

          {/* Video Settings */}
          <div className="space-y-4">
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest flex items-center gap-2">
              <Settings className="w-3 h-3" /> Camera & Export Settings
            </label>
            
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Capture Scale</label>
                <span className="text-xs text-emerald-400 font-mono bg-emerald-400/10 px-1.5 py-0.5 rounded">{cropScale}%</span>
              </div>
              <input 
                type="range" 
                min="10" max="100" 
                value={cropScale}
                onChange={(e) => setCropScale(parseInt(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-white/10 rounded-full appearance-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full"
              />
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex justify-between items-center">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Rotation</label>
                <span className="text-xs text-emerald-400 font-mono bg-emerald-400/10 px-1.5 py-0.5 rounded">{rotation}°</span>
              </div>
              <input 
                type="range" 
                min="-180" max="180" 
                value={rotation}
                onChange={(e) => setRotation(parseInt(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-white/10 rounded-full appearance-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full"
              />
            </div>
            
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Framerate</label>
                <span className="text-xs text-emerald-400 font-mono bg-emerald-400/10 px-1.5 py-0.5 rounded">{fps}fps</span>
              </div>
              <input 
                type="range" 
                min="1" max="60" 
                value={fps}
                onChange={(e) => setFps(parseInt(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-white/10 rounded-full appearance-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full"
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="space-y-1.5">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Resolution</label>
                <select 
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value as any)}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none appearance-none"
                >
                  <option value="native">Native (No Upscaling)</option>
                  <option value="720p">720p (HD)</option>
                  <option value="1080p">1080p (FHD)</option>
                  <option value="4k">4K (UHD)</option>
                  <option value="8k">8K (UHD-2)</option>
                  <option value="16k">16K (Extreme)</option>
                </select>
                {resolution === 'native' && (
                  <div className="text-[10px] text-emerald-400 mt-1">
                    Output: ~{getNativeOutputSize()} px
                  </div>
                )}
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Ratio</label>
                <select 
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as any)}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none appearance-none"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="custom">Custom Box</option>
                </select>
              </div>
              
              {aspectRatio === 'custom' && (
                <div className="grid grid-cols-2 gap-3 pt-2 col-span-2">
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Box Width</label>
                    <input 
                      type="number" 
                      value={customWidth}
                      onChange={(e) => setCustomWidth(parseInt(e.target.value) || 800)}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Box Height</label>
                    <input 
                      type="number" 
                      value={customHeight}
                      onChange={(e) => setCustomHeight(parseInt(e.target.value) || 600)}
                      className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1.5 pt-2">
              <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Export Format</label>
              <select 
                value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as any)}
                className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none appearance-none"
              >
                <option value="mp4">MP4 Video (Browser Encoding)</option>
                <option value="sequence">Image Sequence (ZIP/Folder)</option>
              </select>
            </div>

            <div className="pt-3 space-y-2.5">
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className="relative flex items-center justify-center">
                  <input 
                    type="checkbox" 
                    checked={showBorders}
                    onChange={(e) => setShowBorders(e.target.checked)}
                    className="peer sr-only"
                  />
                  <div className="w-8 h-4 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500"></div>
                </div>
                <span className="text-xs text-zinc-400 group-hover:text-zinc-300 transition-colors">Political Borders</span>
              </label>
              
              <label className="flex items-center gap-3 cursor-pointer group">
                <div className="relative flex items-center justify-center">
                  <input 
                    type="checkbox" 
                    checked={showLabels}
                    onChange={(e) => setShowLabels(e.target.checked)}
                    className="peer sr-only"
                  />
                  <div className="w-8 h-4 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500"></div>
                </div>
                <span className="text-xs text-zinc-400 group-hover:text-zinc-300 transition-colors">City Labels</span>
              </label>

              <label className="flex items-center gap-3 cursor-pointer group">
                <div className="relative flex items-center justify-center">
                  <input 
                    type="checkbox" 
                    checked={colorEnhancement}
                    onChange={(e) => setColorEnhancement(e.target.checked)}
                    className="peer sr-only"
                  />
                  <div className="w-8 h-4 bg-white/10 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-emerald-500"></div>
                </div>
                <span className="text-xs text-zinc-400 group-hover:text-zinc-300 transition-colors">Color Enhancement</span>
              </label>
            </div>
          </div>
          
          {/* Info Box */}
          <div className="bg-emerald-500/5 border border-emerald-500/10 rounded-xl p-3 text-[10px] text-zinc-400 leading-relaxed">
            <p className="flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>Using NASA GIBS MODIS Terra imagery. Resolution is ~250m/px. Best for regional changes (floods, snow, large fires).</span>
            </p>
            {resolution !== 'native' && (
              <p className="mt-2 text-amber-500/80 flex items-start gap-2">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span><strong>Note:</strong> If you zoom in too far, the image will be upscaled and blurry to fill the {resolution} resolution. Use "Native" resolution to prevent this.</span>
              </p>
            )}
            <p className="mt-2 text-zinc-500">
              <strong>Note:</strong> 4K, 8K, and 16K generation requires significant memory and a compatible hardware encoder.
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className={`p-5 border-t border-white/5 space-y-3 bg-black/20 transition-opacity duration-300 ${isUIMinimized ? 'opacity-0 pointer-events-none hidden' : 'opacity-100'}`}>
          <button 
            onClick={() => setIsPlaying(!isPlaying)}
            disabled={isGenerating}
            className="w-full flex items-center justify-center gap-2 bg-white/5 hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed text-white py-2.5 rounded-xl text-sm font-medium transition-all border border-white/5"
          >
            {isPlaying ? <Square className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            {isPlaying ? 'Stop Preview' : 'Play Preview'}
          </button>
          
          <button 
            onClick={generateVideo}
            disabled={isGenerating || isPlaying}
            className="w-full flex items-center justify-center gap-2 bg-emerald-500 hover:bg-emerald-400 disabled:bg-emerald-500/30 disabled:text-emerald-200/50 disabled:cursor-not-allowed text-black py-2.5 rounded-xl text-sm font-bold transition-all shadow-[0_0_20px_rgba(16,185,129,0.2)] hover:shadow-[0_0_25px_rgba(16,185,129,0.4)]"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Rendering {progress}%
              </>
            ) : exportFormat === 'mp4' ? (
              <>
                <Download className="w-4 h-4" />
                Export MP4
              </>
            ) : (
              <>
                <Download className="w-4 h-4" />
                Export to Folder
              </>
            )}
          </button>
        </div>
      </div>

      {/* Top Right Info Overlay */}
      <div className={`absolute top-6 right-6 z-[1000] pointer-events-none flex flex-col items-end gap-2 transition-all duration-300 ${showUI ? 'translate-x-0 opacity-100' : 'translate-x-[120%] opacity-0'}`}>
        <div className="bg-black/40 backdrop-blur-md border border-white/10 rounded-2xl px-5 py-3 shadow-2xl pointer-events-auto">
          <h2 className="text-xl font-bold text-white tracking-tight text-right">{location.name}</h2>
          <p className="text-emerald-400 font-mono mt-0.5 text-sm text-right">
            {format(currentDate, 'MMMM do, yyyy')}
          </p>
        </div>
        
        {/* Progress Bar Overlay when generating */}
        {isGenerating && (
          <div className="bg-black/60 backdrop-blur-xl border border-emerald-500/30 rounded-2xl p-4 shadow-2xl w-64 pointer-events-auto mt-2">
            <div className="flex justify-between text-xs mb-2">
              <span className="text-zinc-300 font-medium">{progress === 100 ? 'Finalizing Export...' : 'Rendering Video'}</span>
              <span className="text-emerald-400 font-mono font-bold">{progress}%</span>
            </div>
            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div 
                className="h-full bg-emerald-500 transition-all duration-300 ease-out shadow-[0_0_10px_rgba(16,185,129,0.5)]"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-[10px] text-zinc-500 mt-2 text-center uppercase tracking-wider">Background rendering active</p>
          </div>
        )}
      </div>

      {/* Bottom Timeline Scrubber */}
      <div className={`absolute bottom-8 left-1/2 -translate-x-1/2 w-full max-w-2xl px-6 z-[1000] pointer-events-none transition-all duration-300 ${showUI ? 'translate-y-0 opacity-100' : 'translate-y-[150%] opacity-0'}`}>
        <div className="bg-black/60 backdrop-blur-xl border border-white/10 rounded-2xl p-4 shadow-2xl pointer-events-auto flex items-center gap-5">
          <span className="text-[11px] text-zinc-400 font-mono w-20 text-right uppercase tracking-wider">
            {format(parseISO(startDate), 'MMM d, yy')}
          </span>
          <input 
            type="range" 
            min={0} 
            max={differenceInDays(parseISO(endDate), parseISO(startDate))}
            value={differenceInDays(currentDate, parseISO(startDate))}
            onChange={(e) => {
              const days = parseInt(e.target.value);
              setCurrentDate(addDays(parseISO(startDate), days));
              setIsPlaying(false);
            }}
            disabled={isGenerating}
            className="flex-1 accent-emerald-500 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer disabled:opacity-50 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full hover:[&::-webkit-slider-thumb]:scale-110 transition-all"
          />
          <span className="text-[11px] text-zinc-400 font-mono w-20 uppercase tracking-wider">
            {format(parseISO(endDate), 'MMM d, yy')}
          </span>
        </div>
      </div>

      {/* Hide UI Toggle Button */}
      <button
        onClick={() => setShowUI(!showUI)}
        className="absolute bottom-6 right-6 z-[1001] bg-black/60 hover:bg-black/80 backdrop-blur-md border border-white/10 rounded-full p-3 text-zinc-400 hover:text-white transition-all shadow-2xl"
        title={showUI ? "Hide UI" : "Show UI"}
      >
        {showUI ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
      </button>
      
      {/* Hidden canvas for video generation */}
      <canvas 
        ref={canvasRef} 
        className="hidden"
      />
    </div>
  );
}