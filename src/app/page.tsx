'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import Matter from 'matter-js';

// --- Constants from PRD ---
const FIELD_WIDTH = 360;
const FIELD_HEIGHT = 640;
const WALL_THICKNESS = 12;

const LEVELS = [
  { level: 1, radius: 9, color: '#FF0000', label: '빨강', score: 0 },
  { level: 2, radius: 11, color: '#FFA500', label: '주황', score: 0 },
  { level: 3, radius: 13, color: '#FFFF00', label: '노랑', score: 0 },
  { level: 4, radius: 15, color: '#008000', label: '초록', score: 0 },
  { level: 5, radius: 17, color: '#87CEEB', label: '하늘', score: 100 },
  { level: 6, radius: 19, color: '#0000FF', label: '파랑', score: 250 },
  { level: 7, radius: 21, color: '#800080', label: '보라', score: 600 },
];

const SPAWN_LEVELS = [1, 2, 3];
const SPAWN_WEIGHTS = [6, 3, 1]; // 60%, 30%, 10%
const GOAL_LEVELS = [5, 6, 7];
const GOAL_WEIGHTS = [2, 3, 5]; // 20%, 30%, 50%

const INITIAL_VELOCITY = { x: 0, y: -10 };
const ANTI_GRAVITY = -0.00055; // Matter.js gravity is scaled differently, tuning required
const STABILIZATION_THRESHOLD = 0.15;

// Helper to get random weighted item
function getWeightedRandom(items: number[], weights: number[]) {
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  let random = Math.random() * totalWeight;
  for (let i = 0; i < items.length; i++) {
    if (random < weights[i]) return items[i];
    random -= weights[i];
  }
  return items[0];
}

export default function CirclePopGame() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Matter.Engine | null>(null);
  const currentBallRef = useRef<Matter.Body | null>(null);
  
  const [score, setScore] = useState(0);
  const [goalLevel, setGoalLevel] = useState<number>(5);
  const [nextSpawnLevel, setNextSpawnLevel] = useState<number>(1);
  const [isGameOver, setIsGameOver] = useState(false);
  const [isReadyToShoot, setIsReadyToShoot] = useState(true);
  const [mouseX, setMouseX] = useState(FIELD_WIDTH / 2);

  // Initialize Goal
  useEffect(() => {
    setGoalLevel(getWeightedRandom(GOAL_LEVELS, GOAL_WEIGHTS));
    setNextSpawnLevel(getWeightedRandom(SPAWN_LEVELS, SPAWN_WEIGHTS));
  }, []);

  const createBall = useCallback((x: number, y: number, level: number, isStatic = false) => {
    const config = LEVELS.find(l => l.level === level);
    if (!config) return null;

    const ball = Matter.Bodies.circle(x, y, config.radius, {
      restitution: 0.2, // Low bounce as per PRD
      friction: 0.3,
      label: `ball-${level}`,
      isStatic: isStatic,
      plugin: { level } // Store level info
    });
    return ball;
  }, []);

  const checkGameOver = useCallback((engine: Matter.Engine, nextLevel: number) => {
    const nextRadius = LEVELS.find(l => l.level === nextLevel)?.radius || 9;
    const minX = WALL_THICKNESS + nextRadius;
    const maxX = FIELD_WIDTH - WALL_THICKNESS - nextRadius;
    
    const bodies = Matter.Composite.allBodies(engine.world).filter(b => !b.isStatic);
    
    // Check if any x position is available
    for (let x = minX; x <= maxX; x += 5) {
      const spawnY = FIELD_HEIGHT + nextRadius + 8;
      let overlapped = false;
      for (const body of bodies) {
        const dist = Math.hypot(body.position.x - x, body.position.y - spawnY);
        if (dist < (body.circleRadius! + nextRadius)) {
          overlapped = true;
          break;
        }
      }
      if (!overlapped) return false; // Found a valid spot
    }
    return true; // No valid spot
  }, []);

  useEffect(() => {
    if (!canvasRef.current) return;

    const engine = Matter.Engine.create();
    engine.gravity.y = -0.55; // Reverse gravity
    engineRef.current = engine;

    const render = Matter.Render.create({
      canvas: canvasRef.current,
      engine: engine,
      options: {
        width: FIELD_WIDTH,
        height: FIELD_HEIGHT,
        wireframes: false,
        background: '#121212',
      },
    });

    // Walls
    const topWall = Matter.Bodies.rectangle(FIELD_WIDTH / 2, WALL_THICKNESS / 2, FIELD_WIDTH, WALL_THICKNESS, { isStatic: true, render: { fillStyle: '#333' } });
    const leftWall = Matter.Bodies.rectangle(WALL_THICKNESS / 2, FIELD_HEIGHT / 2, WALL_THICKNESS, FIELD_HEIGHT, { isStatic: true, render: { fillStyle: '#333' } });
    const rightWall = Matter.Bodies.rectangle(FIELD_WIDTH - WALL_THICKNESS / 2, FIELD_HEIGHT / 2, WALL_THICKNESS, FIELD_HEIGHT, { isStatic: true, render: { fillStyle: '#333' } });
    
    Matter.World.add(engine.world, [topWall, leftWall, rightWall]);

    const runner = Matter.Runner.create();
    Matter.Runner.run(runner, engine);
    Matter.Render.run(render);

    // Collision Handler
    Matter.Events.on(engine, 'collisionStart', (event) => {
      event.pairs.forEach((pair) => {
        const { bodyA, bodyB } = pair;
        const levelA = bodyA.plugin.level;
        const levelB = bodyB.plugin.level;

        if (levelA && levelA === levelB && levelA < 7) {
          const newLevel = levelA + 1;
          const midX = (bodyA.position.x + bodyB.position.x) / 2;
          const midY = (bodyA.position.y + bodyB.position.y) / 2;

          Matter.Composite.remove(engine.world, [bodyA, bodyB]);

          // Check if goal reached
          // Using a functional update for goalLevel is tricky inside event listener
          // We'll use a custom property to check against the state indirectly or trigger a refresh
        }
      });
    });

    // Stability Check for next turn
    const interval = setInterval(() => {
        const bodies = Matter.Composite.allBodies(engine.world).filter(b => !b.isStatic);
        const isStable = bodies.every(b => Math.abs(b.velocity.x) < STABILIZATION_THRESHOLD && Math.abs(b.velocity.y) < STABILIZATION_THRESHOLD);
        
        // Logical merge check (Matter collisionStart can be flaky for multiple merges)
        // Manual distance check for same-level merging
        const toRemove: Matter.Body[] = [];
        const toAdd: {x: number, y: number, level: number}[] = [];

        for (let i = 0; i < bodies.length; i++) {
            for (let j = i + 1; j < bodies.length; j++) {
                const b1 = bodies[i];
                const b2 = bodies[j];
                if (b1.plugin.level === b2.plugin.level && !toRemove.includes(b1) && !toRemove.includes(b2)) {
                    const dist = Math.hypot(b1.position.x - b2.position.x, b1.position.y - b2.position.y);
                    if (dist < (b1.circleRadius! + b2.circleRadius! + 2)) {
                        toRemove.push(b1, b2);
                        toAdd.push({
                            x: (b1.position.x + b2.position.x) / 2,
                            y: (b1.position.y + b2.position.y) / 2,
                            level: b1.plugin.level + 1
                        });
                    }
                }
            }
        }

        if (toRemove.length > 0) {
            Matter.Composite.remove(engine.world, toRemove);
            toAdd.forEach(data => {
                // Check if goal reached
                setGoalLevel(currentGoal => {
                    if (data.level === currentGoal) {
                        setScore(s => s + (LEVELS.find(l => l.level === data.level)?.score || 0));
                        // Re-roll goal
                        return getWeightedRandom(GOAL_LEVELS, GOAL_WEIGHTS);
                    }
                    const ball = createBall(data.x, data.y, data.level);
                    if (ball) Matter.Composite.add(engine.world, ball);
                    return currentGoal;
                });
            });
        }

        if (isStable && !isReadyToShoot && !isGameOver) {
            setIsReadyToShoot(true);
            setNextSpawnLevel(getWeightedRandom(SPAWN_LEVELS, SPAWN_WEIGHTS));
            if (checkGameOver(engine, nextSpawnLevel)) {
                setIsGameOver(true);
            }
        }
    }, 100);

    return () => {
      Matter.Render.stop(render);
      Matter.Runner.stop(runner);
      Matter.Engine.clear(engine);
      clearInterval(interval);
    };
  }, [createBall, isReadyToShoot, isGameOver, nextSpawnLevel, checkGameOver]);

  const handleMouseMove = (e: React.MouseEvent | React.TouchEvent) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = ('touches' in e ? e.touches[0].clientX : e.clientX) - rect.left;
    
    const config = LEVELS.find(l => l.level === nextSpawnLevel);
    if (!config) return;

    const minX = WALL_THICKNESS + config.radius;
    const maxX = FIELD_WIDTH - WALL_THICKNESS - config.radius;
    setMouseX(Math.max(minX, Math.min(maxX, x)));
  };

  const handleShoot = () => {
    if (!isReadyToShoot || isGameOver || !engineRef.current) return;

    const spawnY = FIELD_HEIGHT + (LEVELS.find(l => l.level === nextSpawnLevel)?.radius || 9) + 8;
    const ball = createBall(mouseX, spawnY, nextSpawnLevel);
    
    if (ball) {
      Matter.Body.setVelocity(ball, INITIAL_VELOCITY);
      Matter.Composite.add(engineRef.current.world, ball);
      setIsReadyToShoot(false);
    }
  };

  const restartGame = () => {
    window.location.reload();
  };

  return (
    <div className="flex flex-col items-center justify-center min-h-screen bg-black text-white p-4 font-sans select-none">
      {/* Header Info */}
      <div className="w-full max-w-[360px] flex justify-between items-center mb-6">
        <div>
          <p className="text-gray-500 text-xs uppercase tracking-widest">Score</p>
          <p className="text-2xl font-bold">{score}</p>
        </div>
        <div className="text-center bg-gray-900 px-4 py-2 rounded-xl border border-gray-800">
          <p className="text-gray-500 text-xs uppercase tracking-widest mb-1">Goal</p>
          <div className="flex items-center gap-2">
            <div 
              className="w-4 h-4 rounded-full" 
              style={{ backgroundColor: LEVELS.find(l => l.level === goalLevel)?.color }}
            />
            <span className="font-bold text-lg">{goalLevel}단계</span>
          </div>
        </div>
      </div>

      {/* Field Container */}
      <div 
        className="relative border-2 border-gray-800 rounded-2xl overflow-hidden shadow-2xl"
        onMouseMove={handleMouseMove}
        onTouchMove={handleMouseMove}
        onClick={handleShoot}
      >
        <canvas ref={canvasRef} className="block" />
        
        {/* Shooting Guide */}
        {isReadyToShoot && !isGameOver && (
            <div 
                className="absolute bottom-0 h-full border-l border-dashed border-gray-700 pointer-events-none"
                style={{ left: mouseX, opacity: 0.3 }}
            />
        )}

        {/* Current Ball on Rail */}
        {isReadyToShoot && !isGameOver && (
            <div 
                className="absolute bottom-4 pointer-events-none transition-all duration-75"
                style={{ 
                    left: mouseX, 
                    transform: 'translateX(-50%)',
                    width: (LEVELS.find(l => l.level === nextSpawnLevel)?.radius || 9) * 2,
                    height: (LEVELS.find(l => l.level === nextSpawnLevel)?.radius || 9) * 2,
                    backgroundColor: LEVELS.find(l => l.level === nextSpawnLevel)?.color,
                    borderRadius: '50%',
                    boxShadow: `0 0 15px ${LEVELS.find(l => l.level === nextSpawnLevel)?.color}`
                }}
            />
        )}

        {/* Game Over Overlay */}
        {isGameOver && (
          <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center backdrop-blur-sm">
            <h2 className="text-4xl font-black mb-2 text-red-500">GAME OVER</h2>
            <p className="text-gray-400 mb-8">최종 점수: {score}</p>
            <button 
              onClick={restartGame}
              className="bg-white text-black px-8 py-3 rounded-full font-bold hover:scale-105 transition-transform"
            >
              다시 도전하기
            </button>
          </div>
        )}
      </div>

      <div className="mt-8 text-center max-w-[300px]">
        <p className="text-gray-500 text-sm leading-relaxed">
          좌우로 움직여 위치를 잡고 클릭해서 발사하세요.<br/>
          위로 쌓이는 <span className="text-indigo-400 font-bold underline underline-offset-4">역중력</span>의 압박을 견디며 목표를 달성하세요!
        </p>
      </div>
    </div>
  );
}
