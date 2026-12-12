export class SimulationClock {
  private elapsed = 0
  private started = performance.now()
  private rate = 1
  running = false

  now = () => this.elapsed + (this.running ? ((performance.now() - this.started) / 1000) * this.rate : 0)

  configure(running: boolean, rate: number) {
    this.elapsed = this.now()
    this.started = performance.now()
    this.running = running
    this.rate = rate
  }
}
