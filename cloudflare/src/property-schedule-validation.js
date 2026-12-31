// Pure validation only; no persistence or authorization.
function day(value) {
  if(typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new TypeError("Invalid date");
  const time=Date.parse(value+"T00:00:00Z");
  if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==value) throw new TypeError("Invalid date");
  return time;
}
export function validatePropertySchedule(tasks) {
  if(!Array.isArray(tasks)||tasks.length>500) throw new TypeError("Invalid tasks");
  const ids=new Map();
  for(const task of tasks) {
    if(!task||typeof task.id!=="string"||!task.id.trim()||ids.has(task.id)) throw new TypeError("Invalid task ID");
    const start=day(task.start),end=day(task.end);
    if(end<start) throw new RangeError("End precedes start");
    const dependencies=task.dependencies??[];
    if(!Array.isArray(dependencies)||new Set(dependencies).size!==dependencies.length) throw new TypeError("Invalid dependencies");
    ids.set(task.id,{start,end,dependencies});
  }
  for(const [id,task] of ids) for(const dep of task.dependencies) {
    if(dep===id||!ids.has(dep)) throw new TypeError("Unknown or self dependency");
    if(ids.get(dep).end>=task.start) throw new RangeError("Dependency must finish before task starts");
  }
  return true;
}
