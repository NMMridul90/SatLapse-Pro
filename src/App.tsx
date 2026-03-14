import React, { useState, useRef, useEffect } from 'react';
import { MapComponent } from './components/MapComponent';
import { Play, Square, Download, Search, Settings, Info, Map as MapIcon, Calendar, Video, Loader2 } from 'lucide-react';
import { format, addDays, differenceInDays, parseISO } from 'date-fns';

import { Muxer, ArrayBufferTarget } from 'mp4-muxer';

// Helper to delay execution
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Helper to load images with CORS
const loadImage = (url: string): Promise<HTMLImageElement | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
};

export default function App() {
  const [location, setLocation] = useState({ lat: 37.7749, lng: -122.4194, name: 'San Francisco, CA' });
  const [searchQuery, setSearchQuery] = useState('San Francisco, CA');
  const [zoom, setZoom] = useState(8);
  
  const [startDate, setStartDate] = useState(format(addDays(new Date(), -32), 'yyyy-MM-dd'));
  const [endDate, setEndDate] = useState(format(addDays(new Date(), -2), 'yyyy-MM-dd'));
  const [intervalDays, setIntervalDays] = useState(1);
  const [fps, setFps] = useState(10);
  
  const [resolution, setResolution] = useState<'720p' | '1080p'>('1080p');
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '9:16' | '1:1' | '4:3'>('16:9');
  const [showBorders, setShowBorders] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  
  const [currentDate, setCurrentDate] = useState(parseISO(startDate));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState(0);
  
  const mapRef = useRef<HTMLDivElement>(null);
  const playIntervalRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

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
    const totalDays = differenceInDays(end, start);
    const totalFrames = Math.floor(totalDays / intervalDays) + 1;
    
    const canvas = canvasRef.current || document.createElement('canvas');
    
    // Determine base height based on resolution
    const baseHeight = resolution === '1080p' ? 1080 : 720;
    
    // Calculate width based on aspect ratio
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
    
    // Ensure dimensions are even numbers (required by some encoders)
    canvas.width = canvas.width % 2 === 0 ? canvas.width : canvas.width + 1;
    canvas.height = canvas.height % 2 === 0 ? canvas.height : canvas.height + 1;
    
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      alert('Canvas not supported');
      setIsGenerating(false);
      return;
    }

    let muxer: Muxer<ArrayBufferTarget>;
    let videoEncoder: VideoEncoder;
    let hasError = false;
    
    try {
      muxer = new Muxer({
        target: new ArrayBufferTarget(),
        video: {
          codec: 'avc',
          width: canvas.width,
          height: canvas.height
        },
        fastStart: 'in-memory'
      });

      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
        error: e => {
          console.error('VideoEncoder error:', e);
          alert(`Error encoding video: ${e.message}`);
          setIsGenerating(false);
          hasError = true;
        }
      });

      videoEncoder.configure({
        codec: 'avc1.42E028', // H.264 Baseline Profile, Level 4.0 (supports 1080p)
        width: canvas.width,
        height: canvas.height,
        bitrate: 8_000_000,
        framerate: fps,
      });
    } catch (e) {
      console.error('WebCodecs not supported or failed to initialize:', e);
      alert('Video encoding is not supported in this browser.');
      setIsGenerating(false);
      return;
    }
    
    // Calculate tile coordinates for the center
    const exportZoom = Math.min(Math.floor(zoom), 9);
    const scale = Math.pow(2, zoom - exportZoom);
    
    const n = Math.pow(2, exportZoom);
    const x = n * ((location.lng + 180) / 360);
    const latRad = location.lat * Math.PI / 180;
    const y = n * (1 - (Math.log(Math.tan(latRad) + 1/Math.cos(latRad)) / Math.PI)) / 2;

    const scaledX = x * 256 * scale;
    const scaledY = y * 256 * scale;

    const startX = scaledX - canvas.width / 2;
    const startY = scaledY - canvas.height / 2;

    const tileSize = 256 * scale;

    const minTileX = Math.floor(startX / tileSize);
    const maxTileX = Math.floor((startX + canvas.width) / tileSize);
    const minTileY = Math.floor(startY / tileSize);
    const maxTileY = Math.floor((startY + canvas.height) / tileSize);
    
    // Calculate actual zoom level tile coordinates for crisp labels
    const actualZoom = Math.floor(zoom);
    const actualN = Math.pow(2, actualZoom);
    const actualX = actualN * ((location.lng + 180) / 360);
    const actualY = actualN * (1 - (Math.log(Math.tan(latRad) + 1/Math.cos(latRad)) / Math.PI)) / 2;
    
    const actualStartX = actualX * 256 - canvas.width / 2;
    const actualStartY = actualY * 256 - canvas.height / 2;
    
    const actualMinTileX = Math.floor(actualStartX / 256);
    const actualMaxTileX = Math.floor((actualStartX + canvas.width) / 256);
    const actualMinTileY = Math.floor(actualStartY / 256);
    const actualMaxTileY = Math.floor((actualStartY + canvas.height) / 256);
    
    let currentFrameDate = start;
    let frameCount = 0;
    
    while (currentFrameDate <= end) {
      setCurrentDate(currentFrameDate);
      const timeString = format(currentFrameDate, 'yyyy-MM-dd');
      
      try {
        // Clear canvas
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        const baseTiles: {img: HTMLImageElement, x: number, y: number, w: number, h: number}[] = [];
        const borderTiles: {img: HTMLImageElement, x: number, y: number, w: number, h: number}[] = [];
        const labelTiles: {img: HTMLImageElement, x: number, y: number, w: number, h: number}[] = [];
        
        const tilePromises = [];
        
        // Fetch tiles
        for (let ty = minTileY; ty <= maxTileY; ty++) {
          for (let tx = minTileX; tx <= maxTileX; tx++) {
            const wrapTx = ((tx % n) + n) % n;
            if (ty >= 0 && ty < n) {
              const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_SNPP_CorrectedReflectance_TrueColor/default/${timeString}/GoogleMapsCompatible_Level9/${exportZoom}/${ty}/${wrapTx}.jpg`;
              
              tilePromises.push(
                loadImage(url).then(img => {
                  if (img) baseTiles.push({img, x: tx * tileSize - startX, y: ty * tileSize - startY, w: tileSize, h: tileSize});
                })
              );
              
              if (showBorders) {
                const borderUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/Reference_Features_15m/default/GoogleMapsCompatible_Level9/${exportZoom}/${ty}/${wrapTx}.png`;
                tilePromises.push(
                  loadImage(borderUrl).then(img => {
                    if (img) borderTiles.push({img, x: tx * tileSize - startX, y: ty * tileSize - startY, w: tileSize, h: tileSize});
                  })
                );
              }
            }
          }
        }
        
        // Fetch labels
        if (showLabels) {
          for (let ty = actualMinTileY; ty <= actualMaxTileY; ty++) {
            for (let tx = actualMinTileX; tx <= actualMaxTileX; tx++) {
              const wrapTx = ((tx % actualN) + actualN) % actualN;
              if (ty >= 0 && ty < actualN) {
                const labelUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${actualZoom}/${ty}/${wrapTx}`;
                tilePromises.push(
                  loadImage(labelUrl).then(img => {
                    if (img) labelTiles.push({img, x: tx * 256 - actualStartX, y: ty * 256 - actualStartY, w: 256, h: 256});
                  })
                );
              }
            }
          }
        }
        
        await Promise.all(tilePromises);
        
        // Draw in correct order
        baseTiles.forEach(t => ctx.drawImage(t.img, t.x, t.y, t.w, t.h));
        
        ctx.globalAlpha = 0.5;
        borderTiles.forEach(t => ctx.drawImage(t.img, t.x, t.y, t.w, t.h));
        ctx.globalAlpha = 1.0;
        
        labelTiles.forEach(t => ctx.drawImage(t.img, t.x, t.y, t.w, t.h));
        
        // Draw overlays (Date, Location, Branding)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillRect(40, 40, 400, 100);
        
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 32px Inter, sans-serif';
        ctx.fillText(location.name, 60, 80);
        
        ctx.font = '24px Inter, sans-serif';
        ctx.fillText(format(currentFrameDate, 'MMMM do, yyyy'), 60, 120);
        
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
        ctx.font = '18px Inter, sans-serif';
        ctx.fillText('NASA GIBS VIIRS SNPP', canvas.width - 250, canvas.height - 40);
        
        // Encode the frame
        if (videoEncoder.state !== 'closed') {
          const timestamp = (frameCount * 1000000) / fps; // in microseconds
          const frame = new VideoFrame(canvas, { timestamp });
          videoEncoder.encode(frame, { keyFrame: frameCount % 30 === 0 });
          frame.close();
        } else {
          console.error('VideoEncoder is closed, stopping generation.');
          break;
        }
        
      } catch (err) {
        console.error('Error capturing frame:', err);
      }
      
      frameCount++;
      setProgress(Math.round((frameCount / totalFrames) * 100));
      currentFrameDate = addDays(currentFrameDate, intervalDays);
    }
    
    if (!hasError) {
      try {
        if (videoEncoder.state !== 'closed') {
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
      } catch (e) {
        console.error('Error finalizing video:', e);
        alert('Error finalizing video');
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

      {/* Floating Control Panel */}
      <div className="absolute top-6 left-6 w-80 bg-zinc-950/80 backdrop-blur-2xl border border-white/10 rounded-2xl shadow-2xl z-[1000] flex flex-col max-h-[calc(100vh-3rem)] overflow-hidden transition-all">
        <div className="p-5 border-b border-white/5">
          <h1 className="text-xl font-bold flex items-center gap-2 text-white tracking-tight">
            <Video className="w-5 h-5 text-emerald-400" />
            SatLapse Pro
          </h1>
          <p className="text-[11px] text-zinc-400 mt-1 uppercase tracking-widest font-medium">High-Res Satellite Engine</p>
        </div>
        
        <div className="flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar">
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
                min="1" max="30" 
                value={intervalDays}
                onChange={(e) => setIntervalDays(parseInt(e.target.value))}
                className="w-full accent-emerald-500 h-1 bg-white/10 rounded-full appearance-none [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:rounded-full"
              />
            </div>
          </div>

          {/* Video Settings */}
          <div className="space-y-4">
            <label className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest flex items-center gap-2">
              <Settings className="w-3 h-3" /> Export Settings
            </label>
            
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
                  onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none appearance-none"
                >
                  <option value="720p">720p</option>
                  <option value="1080p">1080p</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-[10px] text-zinc-500 uppercase tracking-wider">Ratio</label>
                <select 
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as '16:9' | '9:16' | '1:1' | '4:3')}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-zinc-300 focus:border-emerald-500/50 focus:outline-none appearance-none"
                >
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                </select>
              </div>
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
            </div>
          </div>
          
          {/* Info Box */}
          <div className="bg-emerald-500/5 border border-emerald-500/10 rounded-xl p-3 text-[10px] text-zinc-400 leading-relaxed">
            <p className="flex items-start gap-2">
              <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
              <span>Using NASA GIBS VIIRS SNPP imagery. Resolution is ~250m/px. Best for regional changes (floods, snow, large fires).</span>
            </p>
            <p className="mt-2 text-zinc-500">
              <strong>Why not Copernicus?</strong> Copernicus Sentinel-2 offers 10m/px resolution, but requires a paid API key for daily arbitrary access. NASA GIBS is the best completely free option for daily global timelapses.
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="p-5 border-t border-white/5 space-y-3 bg-black/20">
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
            ) : (
              <>
                <Download className="w-4 h-4" />
                Export MP4
              </>
            )}
          </button>
        </div>
      </div>

      {/* Top Right Info Overlay */}
      <div className="absolute top-6 right-6 z-[1000] pointer-events-none flex flex-col items-end gap-2">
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
              <span className="text-zinc-300 font-medium">Rendering Video</span>
              <span className="text-emerald-400 font-mono font-bold">{progress}%</span>
            </div>
            <div className="h-1.5 bg-white/10 rounded-full overflow-hidden">
              <div 
                className="h-full bg-emerald-500 transition-all duration-300 ease-out shadow-[0_0_10px_rgba(16,185,129,0.5)]"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-[10px] text-zinc-500 mt-2 text-center uppercase tracking-wider">Do not switch tabs</p>
          </div>
        )}
      </div>

      {/* Bottom Timeline Scrubber */}
      <div className="absolute bottom-8 left-1/2 -translate-x-1/2 w-full max-w-2xl px-6 z-[1000] pointer-events-none">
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
      
      {/* Hidden canvas for video generation */}
      <canvas 
        ref={canvasRef} 
        className="hidden"
      />
    </div>
  );
}
