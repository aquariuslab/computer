; ModuleID = 'tape.c'
source_filename = "tape.c"
target datalayout = "e-m:e-p:32:32-i64:64-n32-S128"
target triple = "riscv32-unknown-unknown-elf"

@.str = private unnamed_addr constant [5 x i8] c"bye\0A\00", align 1
@.str.1 = private unnamed_addr constant [6 x i8] c"args:\00", align 1
@.str.2 = private unnamed_addr constant [24 x i8] c"sum of squares 0..15 = \00", align 1
@softspace_heap_top = internal unnamed_addr global i32 0, align 4
@softspace_heap = internal global [16384 x i8] zeroinitializer, align 16

; Function Attrs: nofree norecurse nounwind memory(readwrite, target_mem0: none, target_mem1: none)
define dso_local i32 @report(i32 noundef %k) local_unnamed_addr #0 {
entry:
  %buf.i = alloca [10 x i8], align 1
  %buf.i3.i = alloca [10 x i8], align 1
  %buf.i.i = alloca [10 x i8], align 1
  %sq = alloca [8 x i32], align 4
  call void @llvm.lifetime.start.p0(ptr nonnull %sq) #6
  br label %for.body

for.body:                                         ; preds = %entry, %for.body
  %i.028 = phi i32 [ 0, %entry ], [ %inc, %for.body ]
  %mul = mul nsw i32 %i.028, %k
  %mul2 = mul i32 %mul, %mul
  %arrayidx = getelementptr inbounds nuw i32, ptr %sq, i32 %i.028
  store i32 %mul2, ptr %arrayidx, align 4, !tbaa !6
  %inc = add nuw nsw i32 %i.028, 1
  %exitcond.not = icmp eq i32 %inc, 8
  br i1 %exitcond.not, label %for.body7, label %for.body, !llvm.loop !10

for.cond.cleanup6:                                ; preds = %softspace_put_u32.exit
  %mul14 = mul i32 %k, -1000
  %cmp.i = icmp slt i32 %mul14, 7
  br i1 %cmp.i, label %if.then.i, label %if.else.i

if.then.i:                                        ; preds = %for.cond.cleanup6
  store volatile i8 45, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %sub.i = sub i32 7, %mul14
  call void @llvm.lifetime.start.p0(ptr nonnull %buf.i.i) #6
  br label %do.body.i.i

do.body.i.i:                                      ; preds = %do.body.i.i, %if.then.i
  %v.addr.0.i.i = phi i32 [ %sub.i, %if.then.i ], [ %div.i.i, %do.body.i.i ]
  %n.0.i.i = phi i32 [ 0, %if.then.i ], [ %inc.i.i, %do.body.i.i ]
  %v.addr.0.i.i.frozen = freeze i32 %v.addr.0.i.i
  %div.i.i = udiv i32 %v.addr.0.i.i.frozen, 10
  %0 = mul i32 %div.i.i, 10
  %rem.i.i.decomposed = sub i32 %v.addr.0.i.i.frozen, %0
  %1 = trunc nuw nsw i32 %rem.i.i.decomposed to i8
  %conv.i.i = or disjoint i8 %1, 48
  %inc.i.i = add nuw nsw i32 %n.0.i.i, 1
  %arrayidx.i.i = getelementptr inbounds nuw i8, ptr %buf.i.i, i32 %n.0.i.i
  store i8 %conv.i.i, ptr %arrayidx.i.i, align 1, !tbaa !13
  %tobool.not.i.i = icmp ult i32 %v.addr.0.i.i, 10
  br i1 %tobool.not.i.i, label %while.body.i.i, label %do.body.i.i, !llvm.loop !14

while.body.i.i:                                   ; preds = %do.body.i.i, %while.body.i.i
  %n.18.i.i = phi i32 [ %dec.i.i, %while.body.i.i ], [ %inc.i.i, %do.body.i.i ]
  %dec.i.i = add nsw i32 %n.18.i.i, -1
  %arrayidx2.i.i = getelementptr inbounds i8, ptr %buf.i.i, i32 %dec.i.i
  %2 = load i8, ptr %arrayidx2.i.i, align 1, !tbaa !13
  store volatile i8 %2, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %tobool1.not.i.i = icmp eq i32 %dec.i.i, 0
  br i1 %tobool1.not.i.i, label %softspace_put_u32.exit.i, label %while.body.i.i, !llvm.loop !15

softspace_put_u32.exit.i:                         ; preds = %while.body.i.i
  call void @llvm.lifetime.end.p0(ptr nonnull %buf.i.i) #6
  br label %softspace_put_i32.exit

if.else.i:                                        ; preds = %for.cond.cleanup6
  %sub15 = add nsw i32 %mul14, -7
  call void @llvm.lifetime.start.p0(ptr nonnull %buf.i3.i) #6
  br label %do.body.i4.i

do.body.i4.i:                                     ; preds = %do.body.i4.i, %if.else.i
  %v.addr.0.i5.i = phi i32 [ %sub15, %if.else.i ], [ %div.i11.i, %do.body.i4.i ]
  %n.0.i6.i = phi i32 [ 0, %if.else.i ], [ %inc.i9.i, %do.body.i4.i ]
  %v.addr.0.i5.i.frozen = freeze i32 %v.addr.0.i5.i
  %div.i11.i = udiv i32 %v.addr.0.i5.i.frozen, 10
  %3 = mul i32 %div.i11.i, 10
  %rem.i7.i.decomposed = sub i32 %v.addr.0.i5.i.frozen, %3
  %4 = trunc nuw nsw i32 %rem.i7.i.decomposed to i8
  %conv.i8.i = or disjoint i8 %4, 48
  %inc.i9.i = add nuw nsw i32 %n.0.i6.i, 1
  %arrayidx.i10.i = getelementptr inbounds nuw i8, ptr %buf.i3.i, i32 %n.0.i6.i
  store i8 %conv.i8.i, ptr %arrayidx.i10.i, align 1, !tbaa !13
  %tobool.not.i12.i = icmp ult i32 %v.addr.0.i5.i, 10
  br i1 %tobool.not.i12.i, label %while.body.i13.i, label %do.body.i4.i, !llvm.loop !14

while.body.i13.i:                                 ; preds = %do.body.i4.i, %while.body.i13.i
  %n.18.i14.i = phi i32 [ %dec.i15.i, %while.body.i13.i ], [ %inc.i9.i, %do.body.i4.i ]
  %dec.i15.i = add nsw i32 %n.18.i14.i, -1
  %arrayidx2.i16.i = getelementptr inbounds i8, ptr %buf.i3.i, i32 %dec.i15.i
  %5 = load i8, ptr %arrayidx2.i16.i, align 1, !tbaa !13
  store volatile i8 %5, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %tobool1.not.i17.i = icmp eq i32 %dec.i15.i, 0
  br i1 %tobool1.not.i17.i, label %softspace_put_u32.exit18.i, label %while.body.i13.i, !llvm.loop !15

softspace_put_u32.exit18.i:                       ; preds = %while.body.i13.i
  call void @llvm.lifetime.end.p0(ptr nonnull %buf.i3.i) #6
  br label %softspace_put_i32.exit

softspace_put_i32.exit:                           ; preds = %softspace_put_u32.exit.i, %softspace_put_u32.exit18.i
  store volatile i8 10, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  call void @llvm.lifetime.end.p0(ptr nonnull %sq) #6
  ret i32 %add

for.body7:                                        ; preds = %for.body, %softspace_put_u32.exit
  %i3.030 = phi i32 [ %inc12, %softspace_put_u32.exit ], [ 0, %for.body ]
  %s.029 = phi i32 [ %add, %softspace_put_u32.exit ], [ 0, %for.body ]
  %arrayidx8 = getelementptr inbounds nuw i32, ptr %sq, i32 %i3.030
  %6 = load i32, ptr %arrayidx8, align 4, !tbaa !6
  call void @llvm.lifetime.start.p0(ptr nonnull %buf.i) #6
  br label %do.body.i

do.body.i:                                        ; preds = %do.body.i, %for.body7
  %v.addr.0.i = phi i32 [ %6, %for.body7 ], [ %div.i, %do.body.i ]
  %n.0.i = phi i32 [ 0, %for.body7 ], [ %inc.i, %do.body.i ]
  %v.addr.0.i.frozen = freeze i32 %v.addr.0.i
  %div.i = udiv i32 %v.addr.0.i.frozen, 10
  %7 = mul i32 %div.i, 10
  %rem.i.decomposed = sub i32 %v.addr.0.i.frozen, %7
  %8 = trunc nuw nsw i32 %rem.i.decomposed to i8
  %conv.i = or disjoint i8 %8, 48
  %inc.i = add nuw nsw i32 %n.0.i, 1
  %arrayidx.i = getelementptr inbounds nuw i8, ptr %buf.i, i32 %n.0.i
  store i8 %conv.i, ptr %arrayidx.i, align 1, !tbaa !13
  %tobool.not.i = icmp ult i32 %v.addr.0.i, 10
  br i1 %tobool.not.i, label %while.body.i, label %do.body.i, !llvm.loop !14

while.body.i:                                     ; preds = %do.body.i, %while.body.i
  %n.18.i = phi i32 [ %dec.i, %while.body.i ], [ %inc.i, %do.body.i ]
  %dec.i = add nsw i32 %n.18.i, -1
  %arrayidx2.i = getelementptr inbounds i8, ptr %buf.i, i32 %dec.i
  %9 = load i8, ptr %arrayidx2.i, align 1, !tbaa !13
  store volatile i8 %9, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %tobool1.not.i = icmp eq i32 %dec.i, 0
  br i1 %tobool1.not.i, label %softspace_put_u32.exit, label %while.body.i, !llvm.loop !15

softspace_put_u32.exit:                           ; preds = %while.body.i
  call void @llvm.lifetime.end.p0(ptr nonnull %buf.i) #6
  %cmp9 = icmp eq i32 %i3.030, 7
  %conv.i27 = select i1 %cmp9, i8 10, i8 32
  store volatile i8 %conv.i27, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %add = add i32 %6, %s.029
  %inc12 = add nuw nsw i32 %i3.030, 1
  %exitcond31.not = icmp eq i32 %inc12, 8
  br i1 %exitcond31.not, label %for.cond.cleanup6, label %for.body7, !llvm.loop !16
}

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.start.p0(ptr captures(none)) #1

; Function Attrs: mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite)
declare void @llvm.lifetime.end.p0(ptr captures(none)) #1

; Function Attrs: nofree norecurse nounwind memory(readwrite, target_mem0: none, target_mem1: none)
define dso_local i32 @echo_upper() local_unnamed_addr #0 {
entry:
  br label %while.cond

while.cond:                                       ; preds = %while.body, %entry
  %n.0 = phi i32 [ 0, %entry ], [ %inc, %while.body ]
  %0 = load volatile i8, ptr inttoptr (i32 268435461 to ptr), align 1, !tbaa !13
  %1 = and i8 %0, 1
  %tobool.not.i = icmp eq i8 %1, 0
  br i1 %tobool.not.i, label %softspace_in.exit, label %if.end.i

if.end.i:                                         ; preds = %while.cond
  %2 = load volatile i8, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %conv1.i = zext i8 %2 to i32
  br label %softspace_in.exit

softspace_in.exit:                                ; preds = %while.cond, %if.end.i
  %retval.0.i = phi i32 [ %conv1.i, %if.end.i ], [ -1, %while.cond ]
  %cmp = icmp sgt i32 %retval.0.i, -1
  br i1 %cmp, label %while.body, label %while.end

while.body:                                       ; preds = %softspace_in.exit
  %3 = add nsw i32 %retval.0.i, -97
  %or.cond = icmp ult i32 %3, 26
  %sub = add nuw nsw i32 %retval.0.i, 224
  %spec.select = select i1 %or.cond, i32 %sub, i32 %retval.0.i
  %conv.i = trunc i32 %spec.select to i8
  store volatile i8 %conv.i, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %inc = add nuw nsw i32 %n.0, 1
  br label %while.cond, !llvm.loop !17

while.end:                                        ; preds = %softspace_in.exit
  ret i32 %n.0
}

; Function Attrs: nofree norecurse noreturn nounwind memory(readwrite, target_mem0: none, target_mem1: none)
define dso_local noundef i32 @finish(i32 noundef %code) local_unnamed_addr #2 {
entry:
  tail call fastcc void @softspace_puts(ptr noundef nonnull @.str) #7
  %tobool.not.i = icmp eq i32 %code, 0
  %shl.i = shl i32 %code, 16
  %or.i = or disjoint i32 %shl.i, 13107
  %cond.i = select i1 %tobool.not.i, i32 21845, i32 %or.i
  store volatile i32 %cond.i, ptr inttoptr (i32 286261248 to ptr), align 1048576, !tbaa !6
  br label %for.cond.i

for.cond.i:                                       ; preds = %for.cond.i, %entry
  br label %for.cond.i, !llvm.loop !18
}

; Function Attrs: inlinehint nofree norecurse nounwind memory(readwrite, target_mem0: none, target_mem1: none)
define internal fastcc void @softspace_puts(ptr noundef readonly captures(none) %s) unnamed_addr #3 {
entry:
  %0 = load i8, ptr %s, align 1, !tbaa !13
  %tobool.not2 = icmp eq i8 %0, 0
  br i1 %tobool.not2, label %while.end, label %while.body

while.body:                                       ; preds = %entry, %while.body
  %1 = phi i8 [ %2, %while.body ], [ %0, %entry ]
  %s.addr.03 = phi ptr [ %incdec.ptr, %while.body ], [ %s, %entry ]
  %incdec.ptr = getelementptr inbounds nuw i8, ptr %s.addr.03, i32 1
  store volatile i8 %1, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %2 = load i8, ptr %incdec.ptr, align 1, !tbaa !13
  %tobool.not = icmp eq i8 %2, 0
  br i1 %tobool.not, label %while.end, label %while.body, !llvm.loop !19

while.end:                                        ; preds = %while.body, %entry
  ret void
}

; Function Attrs: nounwind
define dso_local noundef i32 @trap_above(i32 noundef returned %x, i32 noundef %limit) local_unnamed_addr #4 {
entry:
  %cmp = icmp sgt i32 %x, %limit
  br i1 %cmp, label %if.then, label %if.end

if.then:                                          ; preds = %entry
  tail call void @abort() #8
  br label %if.end

if.end:                                           ; preds = %if.then, %entry
  ret i32 %x
}

declare dso_local void @abort() local_unnamed_addr #5

; Function Attrs: nounwind
define dso_local noundef i32 @main(i32 noundef returned %argc, ptr noundef readonly captures(none) %argv) local_unnamed_addr #4 {
entry:
  %buf.i = alloca [10 x i8], align 1
  br label %while.body.i

while.body.i:                                     ; preds = %while.body.i, %entry
  %0 = phi i8 [ %1, %while.body.i ], [ 97, %entry ]
  %s.addr.03.i.idx = phi i32 [ %s.addr.03.i.add, %while.body.i ], [ 0, %entry ]
  %s.addr.03.i.add = add nuw nsw i32 %s.addr.03.i.idx, 1
  %incdec.ptr.i.ptr = getelementptr inbounds nuw i8, ptr @.str.1, i32 %s.addr.03.i.add
  store volatile i8 %0, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %1 = load i8, ptr %incdec.ptr.i.ptr, align 1, !tbaa !13
  %exitcond = icmp eq i32 %s.addr.03.i.add, 5
  br i1 %exitcond, label %for.cond.preheader, label %while.body.i, !llvm.loop !19

for.cond.preheader:                               ; preds = %while.body.i
  %cmp43 = icmp sgt i32 %argc, 1
  br i1 %cmp43, label %for.body, label %for.cond.cleanup

for.cond.cleanup:                                 ; preds = %softspace_puts.exit35, %for.cond.preheader
  store volatile i8 10, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %2 = load i32, ptr @softspace_heap_top, align 4, !tbaa !20
  %add.i = add i32 %2, 7
  %and.i = and i32 %add.i, -8
  %3 = add i32 %and.i, -16321
  %cmp.i = icmp ult i32 %3, 64
  br i1 %cmp.i, label %softspace_alloc.exit, label %if.end.i

if.end.i:                                         ; preds = %for.cond.cleanup
  %add1.i = add i32 %and.i, 64
  store i32 %add1.i, ptr @softspace_heap_top, align 4, !tbaa !20
  %add.ptr.i = getelementptr inbounds nuw i8, ptr @softspace_heap, i32 %and.i
  br label %softspace_alloc.exit

softspace_alloc.exit:                             ; preds = %for.cond.cleanup, %if.end.i
  %retval.0.i = phi ptr [ %add.ptr.i, %if.end.i ], [ null, %for.cond.cleanup ]
  %tobool.not = icmp eq ptr %retval.0.i, null
  br i1 %tobool.not, label %if.then, label %for.body5.preheader

for.body:                                         ; preds = %for.cond.preheader, %softspace_puts.exit35
  %i.044 = phi i32 [ %inc, %softspace_puts.exit35 ], [ 1, %for.cond.preheader ]
  store volatile i8 32, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %arrayidx = getelementptr inbounds nuw ptr, ptr %argv, i32 %i.044
  %4 = load ptr, ptr %arrayidx, align 4, !tbaa !22
  %5 = load i8, ptr %4, align 1, !tbaa !13
  %tobool.not2.i = icmp eq i8 %5, 0
  br i1 %tobool.not2.i, label %softspace_puts.exit35, label %while.body.i31

while.body.i31:                                   ; preds = %for.body, %while.body.i31
  %6 = phi i8 [ %7, %while.body.i31 ], [ %5, %for.body ]
  %s.addr.03.i32 = phi ptr [ %incdec.ptr.i33, %while.body.i31 ], [ %4, %for.body ]
  %incdec.ptr.i33 = getelementptr inbounds nuw i8, ptr %s.addr.03.i32, i32 1
  store volatile i8 %6, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %7 = load i8, ptr %incdec.ptr.i33, align 1, !tbaa !13
  %tobool.not.i34 = icmp eq i8 %7, 0
  br i1 %tobool.not.i34, label %softspace_puts.exit35, label %while.body.i31, !llvm.loop !19

softspace_puts.exit35:                            ; preds = %while.body.i31, %for.body
  %inc = add nuw nsw i32 %i.044, 1
  %exitcond48.not = icmp eq i32 %inc, %argc
  br i1 %exitcond48.not, label %for.cond.cleanup, label %for.body, !llvm.loop !25

if.then:                                          ; preds = %softspace_alloc.exit
  tail call void @abort() #8
  br label %for.body5.preheader

for.body5.preheader:                              ; preds = %if.then, %softspace_alloc.exit
  br label %for.body5

for.body5:                                        ; preds = %for.body5.preheader, %for.body5
  %i1.045 = phi i32 [ %inc8, %for.body5 ], [ 0, %for.body5.preheader ]
  %mul = mul nuw nsw i32 %i1.045, %i1.045
  %arrayidx6 = getelementptr inbounds nuw i32, ptr %retval.0.i, i32 %i1.045
  store i32 %mul, ptr %arrayidx6, align 4, !tbaa !6
  %inc8 = add nuw nsw i32 %i1.045, 1
  %exitcond49.not = icmp eq i32 %inc8, 16
  br i1 %exitcond49.not, label %for.body14, label %for.body5, !llvm.loop !26

while.body.i36:                                   ; preds = %for.body14, %while.body.i36
  %8 = phi i8 [ %9, %while.body.i36 ], [ 115, %for.body14 ]
  %s.addr.03.i37.idx = phi i32 [ %s.addr.03.i37.add, %while.body.i36 ], [ 0, %for.body14 ]
  %s.addr.03.i37.add = add nuw nsw i32 %s.addr.03.i37.idx, 1
  %incdec.ptr.i38.ptr = getelementptr inbounds nuw i8, ptr @.str.2, i32 %s.addr.03.i37.add
  store volatile i8 %8, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %9 = load i8, ptr %incdec.ptr.i38.ptr, align 1, !tbaa !13
  %exitcond51 = icmp eq i32 %s.addr.03.i37.add, 23
  br i1 %exitcond51, label %softspace_puts.exit40, label %while.body.i36, !llvm.loop !19

softspace_puts.exit40:                            ; preds = %while.body.i36
  call void @llvm.lifetime.start.p0(ptr nonnull %buf.i) #6
  br label %do.body.i

do.body.i:                                        ; preds = %do.body.i, %softspace_puts.exit40
  %v.addr.0.i = phi i32 [ %add, %softspace_puts.exit40 ], [ %div.i, %do.body.i ]
  %n.0.i = phi i32 [ 0, %softspace_puts.exit40 ], [ %inc.i, %do.body.i ]
  %v.addr.0.i.frozen = freeze i32 %v.addr.0.i
  %div.i = udiv i32 %v.addr.0.i.frozen, 10
  %10 = mul i32 %div.i, 10
  %rem.i.decomposed = sub i32 %v.addr.0.i.frozen, %10
  %11 = trunc nuw nsw i32 %rem.i.decomposed to i8
  %conv.i = or disjoint i8 %11, 48
  %inc.i = add nuw nsw i32 %n.0.i, 1
  %arrayidx.i = getelementptr inbounds nuw i8, ptr %buf.i, i32 %n.0.i
  store i8 %conv.i, ptr %arrayidx.i, align 1, !tbaa !13
  %tobool.not.i41 = icmp ult i32 %v.addr.0.i, 10
  br i1 %tobool.not.i41, label %while.body.i42, label %do.body.i, !llvm.loop !14

while.body.i42:                                   ; preds = %do.body.i, %while.body.i42
  %n.18.i = phi i32 [ %dec.i, %while.body.i42 ], [ %inc.i, %do.body.i ]
  %dec.i = add nsw i32 %n.18.i, -1
  %arrayidx2.i = getelementptr inbounds i8, ptr %buf.i, i32 %dec.i
  %12 = load i8, ptr %arrayidx2.i, align 1, !tbaa !13
  store volatile i8 %12, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  %tobool1.not.i = icmp eq i32 %dec.i, 0
  br i1 %tobool1.not.i, label %softspace_put_u32.exit, label %while.body.i42, !llvm.loop !15

softspace_put_u32.exit:                           ; preds = %while.body.i42
  call void @llvm.lifetime.end.p0(ptr nonnull %buf.i) #6
  store volatile i8 10, ptr inttoptr (i32 268435456 to ptr), align 268435456, !tbaa !13
  ret i32 %argc

for.body14:                                       ; preds = %for.body5, %for.body14
  %i10.047 = phi i32 [ %inc17, %for.body14 ], [ 0, %for.body5 ]
  %s.046 = phi i32 [ %add, %for.body14 ], [ 0, %for.body5 ]
  %arrayidx15 = getelementptr inbounds nuw i32, ptr %retval.0.i, i32 %i10.047
  %13 = load i32, ptr %arrayidx15, align 4, !tbaa !6
  %add = add i32 %13, %s.046
  %inc17 = add nuw nsw i32 %i10.047, 1
  %exitcond50.not = icmp eq i32 %inc17, 16
  br i1 %exitcond50.not, label %while.body.i36, label %for.body14, !llvm.loop !27
}

attributes #0 = { nofree norecurse nounwind memory(readwrite, target_mem0: none, target_mem1: none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #1 = { mustprogress nocallback nofree nosync nounwind willreturn memory(argmem: readwrite) }
attributes #2 = { nofree norecurse noreturn nounwind memory(readwrite, target_mem0: none, target_mem1: none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #3 = { inlinehint nofree norecurse nounwind memory(readwrite, target_mem0: none, target_mem1: none) "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #4 = { nounwind "no-builtins" "no-jump-tables"="true" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #5 = { "no-builtins" "no-trapping-math"="true" "stack-protector-buffer-size"="8" "target-cpu"="generic-rv32" "target-features"="+32bit,+i,+m,+zmmul,-a,-b,-c,-d,-e,-experimental-p,-experimental-smpmpmt,-experimental-svukte,-experimental-xrivosvisni,-experimental-xrivosvizip,-experimental-xsfmclic,-experimental-xsfsclic,-experimental-zibi,-experimental-zicfilp,-experimental-zicfiss,-experimental-zvbc32e,-experimental-zvfbfa,-experimental-zvfofp8min,-experimental-zvkgs,-experimental-zvqdotq,-f,-h,-q,-relax,-sdext,-sdtrig,-sha,-shcounterenw,-shgatpa,-shlcofideleg,-shtvala,-shvsatpa,-shvstvala,-shvstvecd,-smaia,-smcdeleg,-smcntrpmf,-smcsrind,-smctr,-smdbltrp,-smepmp,-smmpm,-smnpm,-smrnmi,-smstateen,-ssaia,-ssccfg,-ssccptr,-sscofpmf,-sscounterenw,-sscsrind,-ssctr,-ssdbltrp,-ssnpm,-sspm,-ssqosid,-ssstateen,-ssstrict,-sstc,-sstvala,-sstvecd,-ssu64xl,-supm,-svade,-svadu,-svbare,-svinval,-svnapot,-svpbmt,-svvptc,-v,-xandesbfhcvt,-xandesperf,-xandesvbfhcvt,-xandesvdot,-xandesvpackfph,-xandesvsinth,-xandesvsintload,-xcvalu,-xcvbi,-xcvbitmanip,-xcvelw,-xcvmac,-xcvmem,-xcvsimd,-xmipscbop,-xmipscmov,-xmipsexectl,-xmipslsp,-xqccmp,-xqci,-xqcia,-xqciac,-xqcibi,-xqcibm,-xqcicli,-xqcicm,-xqcics,-xqcicsr,-xqciint,-xqciio,-xqcilb,-xqcili,-xqcilia,-xqcilo,-xqcilsm,-xqcisim,-xqcisls,-xqcisync,-xsfcease,-xsfmm128t,-xsfmm16t,-xsfmm32a16f,-xsfmm32a32f,-xsfmm32a8f,-xsfmm32a8i,-xsfmm32t,-xsfmm64a64f,-xsfmm64t,-xsfmmbase,-xsfvcp,-xsfvfbfexp16e,-xsfvfexp16e,-xsfvfexp32e,-xsfvfexpa,-xsfvfexpa64e,-xsfvfnrclipxfqf,-xsfvfwmaccqqq,-xsfvqmaccdod,-xsfvqmaccqoq,-xsifivecdiscarddlone,-xsifivecflushdlone,-xsmtvdot,-xtheadba,-xtheadbb,-xtheadbs,-xtheadcmo,-xtheadcondmov,-xtheadfmemidx,-xtheadmac,-xtheadmemidx,-xtheadmempair,-xtheadsync,-xtheadvdot,-xventanacondops,-xwchc,-za128rs,-za64rs,-zaamo,-zabha,-zacas,-zalasr,-zalrsc,-zama16b,-zawrs,-zba,-zbb,-zbc,-zbkb,-zbkc,-zbkx,-zbs,-zca,-zcb,-zcd,-zce,-zcf,-zclsd,-zcmop,-zcmp,-zcmt,-zdinx,-zfa,-zfbfmin,-zfh,-zfhmin,-zfinx,-zhinx,-zhinxmin,-zic64b,-zicbom,-zicbop,-zicboz,-ziccamoa,-ziccamoc,-ziccif,-zicclsm,-ziccrse,-zicntr,-zicond,-zicsr,-zifencei,-zihintntl,-zihintpause,-zihpm,-zilsd,-zimop,-zk,-zkn,-zknd,-zkne,-zknh,-zkr,-zks,-zksed,-zksh,-zkt,-ztso,-zvbb,-zvbc,-zve32f,-zve32x,-zve64d,-zve64f,-zve64x,-zvfbfmin,-zvfbfwma,-zvfh,-zvfhmin,-zvkb,-zvkg,-zvkn,-zvknc,-zvkned,-zvkng,-zvknha,-zvknhb,-zvks,-zvksc,-zvksed,-zvksg,-zvksh,-zvkt,-zvl1024b,-zvl128b,-zvl16384b,-zvl2048b,-zvl256b,-zvl32768b,-zvl32b,-zvl4096b,-zvl512b,-zvl64b,-zvl65536b,-zvl8192b" }
attributes #6 = { nounwind }
attributes #7 = { nobuiltin "no-builtins" }
attributes #8 = { nobuiltin nounwind "no-builtins" }

!llvm.module.flags = !{!0, !1, !2, !4}
!llvm.ident = !{!5}
!llvm.errno.tbaa = !{!6}

!0 = !{i32 1, !"wchar_size", i32 4}
!1 = !{i32 1, !"target-abi", !"ilp32"}
!2 = !{i32 6, !"riscv-isa", !3}
!3 = !{!"rv32i2p1_m2p0_zmmul1p0"}
!4 = !{i32 8, !"SmallDataLimit", i32 0}
!5 = !{!"Homebrew clang version 22.1.8"}
!6 = !{!7, !7, i64 0}
!7 = !{!"int", !8, i64 0}
!8 = !{!"omnipotent char", !9, i64 0}
!9 = !{!"Simple C/C++ TBAA"}
!10 = distinct !{!10, !11, !12}
!11 = !{!"llvm.loop.mustprogress"}
!12 = !{!"llvm.loop.unroll.disable"}
!13 = !{!8, !8, i64 0}
!14 = distinct !{!14, !11, !12}
!15 = distinct !{!15, !11, !12}
!16 = distinct !{!16, !11, !12}
!17 = distinct !{!17, !11, !12}
!18 = distinct !{!18, !12}
!19 = distinct !{!19, !11, !12}
!20 = !{!21, !21, i64 0}
!21 = !{!"long", !8, i64 0}
!22 = !{!23, !23, i64 0}
!23 = !{!"p1 omnipotent char", !24, i64 0}
!24 = !{!"any pointer", !8, i64 0}
!25 = distinct !{!25, !11, !12}
!26 = distinct !{!26, !11, !12}
!27 = distinct !{!27, !11, !12}
