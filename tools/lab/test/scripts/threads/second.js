function main(n) {
  print("second starts with " + n + " at " + getTickCount());
  for (var i = 0; i < 3; i++) { delay(100); scriptBroadcast("tick", i); }
  print("second ends at " + getTickCount());
}
