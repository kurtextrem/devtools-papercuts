(module
  (func (export "mix") (param $count i32) (param $value i32) (result i32)
    (block $done
      (loop $step
        (br_if $done (i32.eqz (local.get $count)))
        (local.set $value
          (i32.add
            (i32.rotl
              (i32.xor (i32.mul (local.get $value) (i32.const 1664525)) (local.get $count))
              (i32.const 13))
            (i32.const 1013904223)))
        (local.set $count (i32.sub (local.get $count) (i32.const 1)))
        (br $step)))
    (local.get $value)))
