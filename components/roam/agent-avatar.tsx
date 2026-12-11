/**
 * The agent's identity, shared by the canvas and the workspace home so the
 * two surfaces read as the same agent.
 */
export function AgentAvatar({
  size = 18,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-label="roam"
      role="img"
      className={className ? `shrink-0 ${className}` : "shrink-0"}
    >
      <title>roam</title>
      <path
        fill="var(--background)"
        d="M0 1h16v1h-16zM0 2h5v1h-5zM11 2h5v1h-5zM0 3h4v1h-4zM7 3h2v1h-2zM12 3h4v1h-4zM0 4h3v1h-3zM5 4h6v1h-6zM13 4h3v1h-3zM0 5h2v1h-2zM4 5h5v1h-5zM10 5h2v1h-2zM14 5h2v1h-2zM0 6h2v1h-2zM4 6h4v1h-4zM10 6h2v1h-2zM14 6h2v1h-2zM0 7h2v1h-2zM3 7h4v1h-4zM9 7h4v1h-4zM14 7h2v1h-2zM0 8h2v1h-2zM3 8h4v1h-4zM9 8h4v1h-4zM14 8h2v1h-2zM0 9h2v1h-2zM4 9h2v1h-2zM8 9h4v1h-4zM14 9h2v1h-2zM0 10h2v1h-2zM4 10h2v1h-2zM7 10h5v1h-5zM14 10h2v1h-2zM0 11h3v1h-3zM5 11h6v1h-6zM13 11h3v1h-3zM0 12h4v1h-4zM7 12h2v1h-2zM12 12h4v1h-4zM0 13h5v1h-5zM11 13h5v1h-5zM0 14h16v1h-16zM1 0h14v1h-14zM1 15h14v1h-14z"
      />
      <path
        fill="var(--foreground)"
        d="M2 5h2v1h-2zM12 5h2v1h-2zM2 6h2v1h-2zM12 6h2v1h-2zM2 7h1v1h-1zM13 7h1v1h-1zM2 8h1v1h-1zM7 8h2v1h-2zM13 8h1v1h-1zM2 9h2v1h-2zM6 9h2v1h-2zM12 9h2v1h-2zM2 10h2v1h-2zM6 10h1v1h-1zM12 10h2v1h-2zM3 4h2v1h-2zM11 4h2v1h-2zM3 11h2v1h-2zM11 11h2v1h-2zM4 3h3v1h-3zM9 3h3v1h-3zM4 12h3v1h-3zM9 12h3v1h-3zM5 2h6v1h-6zM5 13h6v1h-6z"
      />
      <path
        fill="var(--primary)"
        d="M7 7h2v1h-2zM8 6h2v1h-2zM9 5h1v1h-1z"
      />
    </svg>
  );
}

export function AgentLabel() {
  return <span className="font-medium text-foreground">roam</span>;
}
