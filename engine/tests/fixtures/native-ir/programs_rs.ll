; ModuleID = 'programs.7f591c2dff7db039-cgu.0'
source_filename = "programs.7f591c2dff7db039-cgu.0"
target datalayout = "e-m:o-p270:32:32-p271:32:32-p272:64:64-i64:64-i128:128-n32:64-S128-Fn32"
target triple = "arm64-apple-macosx11.0.0"

@alloc_c3a58ed8231755219b61767343ed7e50 = private unnamed_addr constant [12 x i8] c"programs.rs\00", align 1
@alloc_26dd6cd81629dbf190ec6234ecf0b461 = private unnamed_addr constant <{ ptr, [16 x i8] }> <{ ptr @alloc_c3a58ed8231755219b61767343ed7e50, [16 x i8] c"\0B\00\00\00\00\00\00\00\13\00\00\00\12\00\00\00" }>, align 8
@alloc_f766c9db8959171b96e3ccf2c921efc0 = private unnamed_addr constant <{ ptr, [16 x i8] }> <{ ptr @alloc_c3a58ed8231755219b61767343ed7e50, [16 x i8] c"\0B\00\00\00\00\00\00\004\00\00\00\0B\00\00\00" }>, align 8

; __rustc::rust_begin_unwind
; Function Attrs: nofree norecurse noreturn nosync nounwind memory(none)
define void @_RNvCsmjof0Uf3t1_7___rustc17rust_begin_unwind(ptr noalias noundef readonly align 8 captures(none) dereferenceable(24) %_1) unnamed_addr #0 {
start:
  br label %bb1

bb1:                                              ; preds = %bb1, %start
  br label %bb1
}

; Function Attrs: nofree norecurse nosync nounwind memory(none)
define noundef i32 @count_primes(i32 noundef %0) unnamed_addr #1 {
start:
  %composite = alloca [256 x i8], align 1
  call void @llvm.lifetime.start.p0(i64 256, ptr nonnull %composite)
  call void @llvm.memset.p0.i64(ptr noundef nonnull align 1 dereferenceable(256) %composite, i8 0, i64 256, i1 false)
  %spec.store.select = tail call i32 @llvm.umin.i32(i32 %0, i32 256)
  %limit1 = zext nneg i32 %spec.store.select to i64
  %_619 = icmp ugt i32 %0, 2
  br i1 %_619, label %bb5, label %bb15

bb15:                                             ; preds = %bb14, %start
  %count.sroa.0.0.lcssa = phi i32 [ 0, %start ], [ %count.sroa.0.1, %bb14 ]
  call void @llvm.lifetime.end.p0(i64 256, ptr nonnull %composite)
  ret i32 %count.sroa.0.0.lcssa

bb5:                                              ; preds = %start, %bb14
  %count.sroa.0.021 = phi i32 [ %count.sroa.0.1, %bb14 ], [ 0, %start ]
  %i.sroa.0.020 = phi i64 [ %6, %bb14 ], [ 2, %start ]
  %1 = getelementptr inbounds nuw i8, ptr %composite, i64 %i.sroa.0.020
  %2 = load i8, ptr %1, align 1, !range !2, !noundef !3
  %_8 = trunc nuw i8 %2 to i1
  br i1 %_8, label %bb14, label %bb7

bb7:                                              ; preds = %bb5
  %_0.i = add i32 %count.sroa.0.021, 1
  %3 = mul nuw nsw i64 %i.sroa.0.020, %i.sroa.0.020
  %_1517 = icmp samesign ult i64 %3, %limit1
  br i1 %_1517, label %bb10, label %bb14

bb10:                                             ; preds = %bb7, %bb10
  %j.sroa.0.018 = phi i64 [ %5, %bb10 ], [ %3, %bb7 ]
  %4 = getelementptr inbounds nuw i8, ptr %composite, i64 %j.sroa.0.018
  store i8 1, ptr %4, align 1
  %5 = add nuw nsw i64 %j.sroa.0.018, %i.sroa.0.020
  %_15 = icmp samesign ult i64 %5, %limit1
  br i1 %_15, label %bb10, label %bb14

bb14:                                             ; preds = %bb10, %bb7, %bb5
  %count.sroa.0.1 = phi i32 [ %count.sroa.0.021, %bb5 ], [ %_0.i, %bb7 ], [ %_0.i, %bb10 ]
  %6 = add nuw nsw i64 %i.sroa.0.020, 1
  %exitcond.not = icmp eq i64 %6, %limit1
  br i1 %exitcond.not, label %bb15, label %bb5
}

; Function Attrs: nounwind
define noundef range(i32 0, -2147483647) i32 @isqrt(i32 noundef %n) unnamed_addr #2 {
start:
  %_2 = icmp ult i32 %n, 2
  br i1 %_2, label %bb7, label %bb2

bb2:                                              ; preds = %start
  %_4 = lshr i32 %n, 1
  %0 = sub i32 %n, %_4
  %_88 = icmp ult i32 %0, %n
  br i1 %_88, label %bb4, label %bb7

bb4:                                              ; preds = %bb2, %bb5
  %y.sroa.0.09 = phi i32 [ %1, %bb5 ], [ %0, %bb2 ]
  %_15 = icmp eq i32 %y.sroa.0.09, 0
  br i1 %_15, label %panic, label %bb5

bb7:                                              ; preds = %bb5, %bb2, %start
  %x.sroa.0.1 = phi i32 [ %n, %start ], [ %n, %bb2 ], [ %y.sroa.0.09, %bb5 ]
  ret i32 %x.sroa.0.1

bb5:                                              ; preds = %bb4
  %_13 = udiv i32 %n, %y.sroa.0.09
  %_11 = add i32 %_13, %y.sroa.0.09
  %1 = lshr i32 %_11, 1
  %_8 = icmp ult i32 %1, %y.sroa.0.09
  br i1 %_8, label %bb4, label %bb7

panic:                                            ; preds = %bb4
; call core::panicking::panic_const::panic_const_div_by_zero
  tail call void @_ZN4core9panicking11panic_const23panic_const_div_by_zero17ha96ba5ab55270193E(ptr noalias noundef readonly align 8 captures(address, read_provenance) dereferenceable(24) @alloc_26dd6cd81629dbf190ec6234ecf0b461) #9
  unreachable
}

; Function Attrs: nounwind
define void @reverse(ptr noundef captures(none) %p, i32 noundef %n) unnamed_addr #2 {
start:
  %_4 = zext i32 %n to i64
  %_78 = icmp ugt i32 %n, 1
  br i1 %_78, label %bb3.preheader, label %bb5

bb3.preheader:                                    ; preds = %start
  %0 = add nuw nsw i64 %_4, 1
  br label %bb3

bb5:                                              ; preds = %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit", %start
  ret void

bb3:                                              ; preds = %bb3.preheader, %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit"
  %_811 = phi i64 [ %_8, %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit" ], [ 1, %bb3.preheader ]
  %i.sroa.0.010 = phi i64 [ %_811, %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit" ], [ 0, %bb3.preheader ]
  %j.sroa.0.09 = phi i64 [ %1, %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit" ], [ %_4, %bb3.preheader ]
  tail call void @llvm.experimental.noalias.scope.decl(metadata !4)
  %exitcond.not = icmp eq i64 %_811, %0
  br i1 %exitcond.not, label %panic.i, label %"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit"

panic.i:                                          ; preds = %bb3
; call core::panicking::panic_bounds_check
  tail call void @_ZN4core9panicking18panic_bounds_check17hd10039b22f4872ddE(i64 noundef %i.sroa.0.010, i64 noundef range(i64 0, 4294967296) %_4, ptr noalias noundef readonly align 8 captures(address, read_provenance) dereferenceable(24) @alloc_f766c9db8959171b96e3ccf2c921efc0) #9, !noalias !4
  unreachable

"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E.exit": ; preds = %bb3
  %1 = add nsw i64 %j.sroa.0.09, -1
  %pa.i = getelementptr inbounds nuw i8, ptr %p, i64 %i.sroa.0.010
  %pb.i = getelementptr inbounds nuw i8, ptr %p, i64 %1
  %tmp.sroa.0.0.copyload.i.i = load i8, ptr %pa.i, align 1, !alias.scope !4
  %2 = load i8, ptr %pb.i, align 1, !alias.scope !4
  store i8 %2, ptr %pa.i, align 1, !alias.scope !4
  store i8 %tmp.sroa.0.0.copyload.i.i, ptr %pb.i, align 1, !alias.scope !4
  %_8 = add nuw nsw i64 %_811, 1
  %_7 = icmp ult i64 %_8, %1
  br i1 %_7, label %bb3, label %bb5
}

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.start.p0(i64 immarg, ptr captures(none)) #3

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.end.p0(i64 immarg, ptr captures(none)) #3

; core::panicking::panic_bounds_check
; Function Attrs: cold minsize noinline noreturn nounwind optsize
declare void @_ZN4core9panicking18panic_bounds_check17hd10039b22f4872ddE(i64 noundef, i64 noundef, ptr noalias noundef readonly align 8 captures(address, read_provenance) dereferenceable(24)) unnamed_addr #4

; Function Attrs: mustprogress nocallback nofree nounwind willreturn memory(argmem: write)
declare void @llvm.memset.p0.i64(ptr writeonly captures(none), i8, i64, i1 immarg) #5

; core::panicking::panic_const::panic_const_div_by_zero
; Function Attrs: cold noinline noreturn nounwind
declare void @_ZN4core9panicking11panic_const23panic_const_div_by_zero17ha96ba5ab55270193E(ptr noalias noundef readonly align 8 captures(address, read_provenance) dereferenceable(24)) unnamed_addr #6

; Function Attrs: nocallback nofree nosync nounwind speculatable willreturn memory(none)
declare i32 @llvm.umin.i32(i32, i32) #7

; Function Attrs: nocallback nofree nosync nounwind willreturn memory(inaccessiblemem: readwrite)
declare void @llvm.experimental.noalias.scope.decl(metadata) #8

attributes #0 = { nofree norecurse noreturn nosync nounwind memory(none) "frame-pointer"="non-leaf" "probe-stack"="inline-asm" "target-cpu"="apple-m1" }
attributes #1 = { nofree norecurse nosync nounwind memory(none) "frame-pointer"="non-leaf" "probe-stack"="inline-asm" "target-cpu"="apple-m1" }
attributes #2 = { nounwind "frame-pointer"="non-leaf" "probe-stack"="inline-asm" "target-cpu"="apple-m1" }
attributes #3 = { mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite) }
attributes #4 = { cold minsize noinline noreturn nounwind optsize "frame-pointer"="non-leaf" "probe-stack"="inline-asm" "target-cpu"="apple-m1" }
attributes #5 = { mustprogress nocallback nofree nounwind willreturn memory(argmem: write) }
attributes #6 = { cold noinline noreturn nounwind "frame-pointer"="non-leaf" "probe-stack"="inline-asm" "target-cpu"="apple-m1" }
attributes #7 = { nocallback nofree nosync nounwind speculatable willreturn memory(none) }
attributes #8 = { nocallback nofree nosync nounwind willreturn memory(inaccessiblemem: readwrite) }
attributes #9 = { noinline noreturn nounwind }

!llvm.module.flags = !{!0}
!llvm.ident = !{!1}

!0 = !{i32 8, !"PIC Level", i32 2}
!1 = !{!"rustc version 1.94.1 (e408947bf 2026-03-25) (built from a source tarball)"}
!2 = !{i8 0, i8 2}
!3 = !{}
!4 = !{!5}
!5 = distinct !{!5, !6, !"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E: %self.0"}
!6 = distinct !{!6, !"_ZN4core5slice29_$LT$impl$u20$$u5b$T$u5d$$GT$4swap17hf44235b70ddb9164E"}
